import $ from "jquery";
import memoize from "memoizee";
import BaseVideo from "./baseVideo";
import { isRtl, isSameLanguage } from "/src/util/lang.js";

// https://terrillthompson.com/648
// https://developers.google.com/youtube/iframe_api_reference
// intercept youtube subtitle and concat dual sub
// flow
// 1. listen url change
// 2. get video lang from url   from inject script
// 3. turn on caption with given video lang  from inject script
// 4. intercept caption request  from inject script
// 5. modify request output as dual subtitle  from inject script
// other feature
// caption on off detect
// caption hover detect

export default class Youtube extends BaseVideo {
  static sitePattern = /^(https:\/\/)(www\.youtube\.com)/;
  static captionRequestPattern =
    /^(https:\/\/)(www\.youtube\.com)(\/api\/timedtext)/;
  static baseUrl = "https://www.youtube.com";
  static playerSelector = "#movie_player video";
  static playerApiSelector = ".html5-video-player";
  static captionContainerSelector =
    "#movie_player .ytp-caption-window-container";
  static captionWindowSelector = "#movie_player .caption-window";
  static captionBoxSelector = "#movie_player .ytp-caption-segment";
  static listenButtonSelector = ".ytp-subtitles-button";

  static useManualIntercept = true; //interceptor start manually
  static activeVideoId = ""; //video whose caption is being set
  static activateCount = 0;

  // auto start message listener for inject script
  static #injectScriptConstructor = (() => {
    this.listenMessageFrameFromInject();
  })();

  static async handleUrlChange(url = window.location.href) {
    this.pausedByExtension = false;
    this.callMethodFromInject("activateCaption", url);
  }

  static async activateCaption(url) {
    // async function activateCaption(url = window.location.href) {
    // a newer navigation makes every pending activation stale
    var activateId = ++this.activateCount;
    var isStale = () => activateId != this.activateCount;
    if (!this.isVideoUrl(url) || this.setting["detectSubtitle"] == "null") {
      this.killIntercept();
      return;
    }
    // skip if user caption off
    if (this.setting["subtitleButtonToggle"] == "false") {
      return;
    }
    this.activeVideoId = this.isEmbedWithoutId(url) ? "" : this.getVideoId(url);
    //wait until the player moved on to this video, not just any loaded video
    await this.waitUntil(() => isStale() || this.checkPlayerReady());
    if (isStale()) return;
    if (!this.activeVideoId) {
      this.activeVideoId = this.getPlayerApi().get(0).getVideoData().video_id;
      url = `${this.baseUrl}/embed/${this.activeVideoId}`;
    }
    //get video lang
    var { lang, tlang } = await this.guessVideoLang(url);
    if (isStale()) return;
    //turn on caption
    await this.interceptCaption(); // start caption intercept
    this.loadCaption(); // turn on caption for embed video
    this.setPlayerCaption(lang, tlang); //turn on caption on specified lang
    await this.waitRandom(4000, 5000);
    if (isStale()) return;
    this.reloadCaption(); //reset previous caption immediately
  }

  // player control advance================================
  static getPlayerApi() {
    // the page can hold several players (main, shorts, hover preview)
    return $(this.playerApiSelector).filter(
      (index, ele) => {
        var videoId = ele.getVideoData?.()?.video_id;
        return this.activeVideoId ? videoId == this.activeVideoId : videoId;
      }
    );
  }
  static checkPlayerReady() {
    return this.getPlayerApi().find("video").get(0)?.readyState >= 3;
  }
  static reloadCaption() {
    this.getPlayerApi().each((index, ele) => {
      ele.setOption("captions", "reload", true);
    });
  }
  static loadCaption() {
    this.getPlayerApi().each((index, ele) => {
      ele.loadModule("captions");
    });
  }
  static setPlayerCaption(lang, translationLanguage) {
    this.getPlayerApi().each((index, ele) => {
      ele.setOption("captions", "track", {
        languageCode: lang,
        translationLanguage,
      });
    });
  }

  // additional listen==============================
  static async handleButtonKey(e) {
    this.handleCaptionOnOff(e);
  }
  static async handleCaptionOnOff(e) {
    if (e?.code == "KeyC" || e?.button == 0) {
      this.setting["subtitleButtonToggle"] = $(this.listenButtonSelector).attr(
        "aria-pressed"
      );
      this.setting.save();
    }
  }

  //requestSubtitle=============================
  static async requestSubtitle(subUrl, lang, tlang, videoId) {
    if (lang) {
      var userSubUrl = await this.getUserGeneratedSubUrl(subUrl, lang);
      if (userSubUrl) {
        var userSub = await this.requestUserGeneratedSub(userSubUrl);
        if (!this.isSubtitleEmpty(userSub)) {
          return userSub;
        }
      }
      subUrl = this.getTranslatedSubtitleUrl(subUrl, lang);
    }
    var json;
    try {
      // rawFetch = native fetch (bypasses our interceptor) so this timedtext
      // request isn't re-intercepted into infinite recursion now that fetch is
      // intercepted alongside XHR.
      var res = await this.rawFetch(subUrl);
      json = await res.json();
    } catch (error) {
      console.log(error);
    }

    try {
      // Only fall back to video.google.com/timedtext for this failed request
      // instead of sticking a global flag that forces every future request
      // cross-origin.
      if (!json) {
        const res = await this.rawFetch(this.getTrafficSafeUrl(subUrl));
        json = await res.json();
      }
    } catch (error) {
      console.error("Failed to fetch subtitle:", error);
    }
    return json;
  }
  static async requestUserGeneratedSub(url) {
    try {
      var res = await this.rawFetch(url);
      return await res.json();
    } catch (error) {
      console.log(error);
    }
  }
  // youtube's parseSubtitle() turns a failed fetch into a valid-looking track
  // with no events; that is a failure, not a subtitle
  static isSubtitleEmpty(sub) {
    return !sub?.events?.length;
  }
  static getTrafficSafeUrl(url) {
    const urlObj = new URL(url);
    urlObj.hostname = "video.google.com";
    urlObj.pathname = "/timedtext";
    return urlObj.toString();
  }

  static getTranslatedSubtitleUrl(subUrl, lang) {
    var url = new URL(subUrl);
    url.searchParams.set("tlang", lang);
    return url.toString();
  }

  static async getUserGeneratedSubUrl(subUrl, lang) {
    var metaData = await this.getYoutubeMetaDataCached(this.getVideoId(subUrl));
    var captionList =
      metaData?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    //get one that is selected language sub, not auto generated.
    // guard the filter: when the metadata shape lacks captionTracks a bare
    // .filter() throws and silently kills the whole dual-sub assembly; instead
    // fall through (return "") so the caller uses the tlang auto-translated url.
    var userCaptionList = captionList?.filter((caption) => !caption?.kind);
    var langUrl = (
      userCaptionList?.find((caption) => caption.languageCode == lang) ||
      userCaptionList?.find((caption) =>
        isSameLanguage(caption.languageCode, lang)
      )
    )?.baseUrl;
    if (!langUrl) {
      return "";
    }
    var url = new URL(langUrl, this.baseUrl);
    // the metadata url lacks the player's own parameters (session token, client)
    for (var [key, value] of new URL(subUrl).searchParams) {
      if (
        !url.searchParams.has(key) &&
        !["lang", "tlang", "kind", "name"].includes(key)
      ) {
        url.searchParams.set(key, value);
      }
    }
    url.searchParams.set("fmt", "json3");
    return url.toString();
  }

  // merge a rolling caption chunk into the accumulated line, removing the
  // overlap so ASR "rolling" captions don't duplicate. Word-level (split on
  // space) so it never merges mid-word. (#90)
  static mergeCaptionText(acc, next) {
    if (!next) return acc;
    if (!acc) return next;
    if (acc.endsWith(next)) return acc; // exact duplicate tail
    if (next.startsWith(acc)) return next; // cumulative — new supersedes old
    var words = next.split(" ");
    for (var i = words.length; i > 0; i--) {
      var head = words.slice(0, i).join(" ");
      if (acc.endsWith(head)) {
        var rest = words.slice(i).join(" ");
        return rest ? `${acc} ${rest}` : acc;
      }
    }
    return `${acc} ${next}`;
  }

  // strip inline caption markup (tags) to plain text; <br> -> space so a line
  // break can't glue words. Whitespace collapsed but NOT trimmed (callers trim
  // where needed) so join spaces between colored runs survive.
  static cleanSubText(s) {
    return String(s)
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/?[a-zA-Z][^>]*>/g, "")
      .replace(/\s+/g, " ");
  }

  // return (or add) the pen index for an RGB color. pen 0 stays the default.
  static getPenId(pens, rgb) {
    for (var i = 1; i < pens.length; i++) {
      if (pens[i].fcColor === rgb) return i;
    }
    pens.push({ fcColor: rgb });
    return pens.length - 1;
  }

  // Convert inline <font color="#RRGGBB(AA)">...</font> runs into json3 segs
  // that reference a colored pen, so YouTube renders the color instead of us
  // leaking the tag as text (old bug) or stripping the color away. Any other
  // tags are removed. Falls back gracefully: a non-font caption becomes a
  // single plain seg; an unknown pen color just renders uncolored.
  static buildColoredSegs(raw, pens) {
    var parts = [];
    var lastIndex = 0;
    var m;
    var re =
      /<font\b[^>]*?\bcolor\s*=\s*["']?#?([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?["']?[^>]*>([\s\S]*?)<\/font>/gi;
    while ((m = re.exec(raw)) !== null) {
      parts.push({ t: this.cleanSubText(raw.slice(lastIndex, m.index)), pen: 0 });
      parts.push({ t: this.cleanSubText(m[2]), pen: this.getPenId(pens, parseInt(m[1], 16)) });
      lastIndex = re.lastIndex;
    }
    parts.push({ t: this.cleanSubText(raw.slice(lastIndex)), pen: 0 });
    parts = parts.filter((p) => p.t.length);
    if (parts.length === 0) return [{ utf8: "" }];
    // trim only the outer edges so inter-run join spaces are kept
    parts[0].t = parts[0].t.replace(/^\s+/, "");
    parts[parts.length - 1].t = parts[parts.length - 1].t.replace(/\s+$/, "");
    parts = parts.filter((p) => p.t.length);
    if (parts.length === 0) return [{ utf8: "" }];
    return parts.map((p) => (p.pen ? { utf8: p.t, pPenId: p.pen } : { utf8: p.t }));
  }

  // Trim prevEv so it ends just before nextStartMs when consecutive cues overlap.
  static trimOverlappingEvent(prevEv, nextStartMs) {
    if (
      prevEv &&
      nextStartMs > prevEv.tStartMs &&
      prevEv.tStartMs + prevEv.dDurationMs > nextStartMs
    ) {
      prevEv.dDurationMs = Math.max(1, nextStartMs - prevEv.tStartMs - 1);
    }
  }

  // Show both lines while a cue runs inside prevEv, then prevEv alone again.
  static splitNestedEvent(prevEv, event) {
    var prevEnd = prevEv.tStartMs + prevEv.dDurationMs;
    var eventEnd = event.tStartMs + event.dDurationMs;
    var bothEnd = Math.min(prevEnd, eventEnd);
    var rest = prevEnd > eventEnd ? prevEv : event;
    var both = {
      ...prevEv,
      tStartMs: event.tStartMs,
      dDurationMs: bothEnd - event.tStartMs,
      segs: [...prevEv.segs, { utf8: "\n" }, ...event.segs],
    };
    var tail = {
      ...rest,
      tStartMs: bothEnd,
      dDurationMs: Math.max(prevEnd, eventEnd) - bothEnd,
      segs: [...rest.segs],
    };
    return tail.dDurationMs > 0 ? [both, tail] : [both];
  }
  static isAsrSubtitle(subtitle, url) {
    return (
      /[?&]kind=asr(&|$)/.test(url) ||
      subtitle.events.some(
        (event) =>
          event.aAppend || event.segs?.some((seg) => seg.tOffsetMs != null)
      )
    );
  }

  // concat sub=====================================
  static parseSubtitle(subtitle, lang, url) {
    if (!subtitle?.events) {
      return {events: [], pens: [{}], wireMagic: "pb3", wpWinPositions: [{}], wsWinStyles: [{}]};
    }
    // RTL languages (Arabic, Hebrew, ...) need right justification + RTL base
    // direction so word order, embedded LTR runs (e.g. "LLM") and numbers render
    // correctly. wsWinStyleId 2 carries juJustifCode:1 (rtl). (#206)
    var rtl = isRtl(lang);
    var isAsr = this.isAsrSubtitle(subtitle, url);
    var newEvents = [];
    var pens = [{}]; // pen 0 = default; <font color> runs add entries (below)
    var windowModes = {};
    for (var metaEvent of subtitle.events) {
      if (metaEvent.id != null && metaEvent.wsWinStyleId != null) {
        windowModes[metaEvent.id] =
          subtitle.wsWinStyles?.[metaEvent.wsWinStyleId]?.mhModeHint;
      }
    }
    var forceNewEvent = false;
    var prevHasNewline = false;
    var maxMergedSpanMs = 5000;

    for (var event of subtitle.events) {
      if (!event.segs || !event.dDurationMs) {
        continue;
      }
      var oneLineSub = event.segs
        .reduce((acc, cur) => (acc += cur.utf8), "");
      // plain text (tags stripped) for the dedup / merge / "\n" checks below
      var oneLineSubTrim = this.cleanSubText(oneLineSub).trim();

      // Standalone newline/whitespace separator (e.g. ASR aAppend "\n"):
      // trim the active cue if it overlaps and start the next cue fresh
      // without leaving an empty event in newEvents.
      if (!oneLineSubTrim) {
        if (oneLineSub.includes("\n")) {
          forceNewEvent = true;
          this.trimOverlappingEvent(
            newEvents[newEvents.length - 1],
            event.tStartMs
          );
        }
        continue;
      }

      var hasInternalNewline = /\n/.test(oneLineSub.trim());
      var isPopOnWindow =
        event.wWinId != null && windowModes[event.wWinId] === 0;
      var prevEv = newEvents[newEvents.length - 1];
      var mergedSpanMs = prevEv
        ? event.tStartMs + event.dDurationMs - prevEv.tStartMs
        : 0;

      var newEvent = {
        tStartMs: event.tStartMs,
        dDurationMs: event.dDurationMs,
        wsWinStyleId: rtl ? 2 : 1,
        // preserve inline <font color> styling as json3 pens so the color
        // renders, instead of leaking the tag as text or stripping the color.
        segs: this.buildColoredSegs(oneLineSub, pens),
      };
      // written captions overlap on purpose (two speakers), only a line that
      // repeats the previous one is a rolling caption
      var isRolling =
        isAsr ||
        (prevEv &&
          oneLineSubTrim.startsWith(prevEv.segs.map((s) => s.utf8).join("")));
      var isNested =
        prevEv &&
        !isRolling &&
        prevEv.tStartMs + prevEv.dDurationMs > event.tStartMs &&
        event.tStartMs >= prevEv.tStartMs &&
        (event.tStartMs == prevEv.tStartMs ||
          event.tStartMs + event.dDurationMs <=
            prevEv.tStartMs + prevEv.dDurationMs);
      if (isNested) {
        forceNewEvent = false;
        prevHasNewline = hasInternalNewline;
        if (event.tStartMs == prevEv.tStartMs) {
          newEvents.pop();
        }
        newEvents.push(...this.splitNestedEvent({ ...prevEv }, newEvent));
        this.trimOverlappingEvent(prevEv, event.tStartMs);
        continue;
      }

      // Start a new cue whenever cues don't overlap, a newline/window boundary
      // separates them, or merging would chain cues past a single-caption span
      // (preventing overlapping non-ASR cues from merging into the whole transcript).
      if (
        !prevEv ||
        !isRolling ||
        forceNewEvent ||
        prevEv.tStartMs + prevEv.dDurationMs <= event.tStartMs ||
        prevHasNewline ||
        hasInternalNewline ||
        isPopOnWindow ||
        prevEv.dDurationMs > maxMergedSpanMs ||
        mergedSpanMs > maxMergedSpanMs
      ) {
        forceNewEvent = false;
        prevHasNewline = hasInternalNewline;
        newEvents.push(newEvent);

        // Trim the previous cue so overlapping consecutive cues do not stack.
        this.trimOverlappingEvent(prevEv, event.tStartMs);
      } else {
        // overlapping events get merged into the previous line. Auto-generated
        // (ASR) captions roll the same line repeatedly, so a plain append
        // produced duplicated subtitles like "AA BB"; dedupe the overlap. (#90)
        // rolling ASR lines get merged; collapse the previous (possibly
        // multi-seg colored) line to one plain seg, then dedupe the overlap.
        prevEv.segs = [
          {
            utf8: this.mergeCaptionText(
              prevEv.segs.map((s) => s.utf8).join(""),
              oneLineSubTrim
            ),
          },
        ];

        // increase duration upto current sub
        prevEv.dDurationMs = Math.max(
          prevEv.dDurationMs,
          event.tStartMs - prevEv.tStartMs + event.dDurationMs
        );
      }
    }

    return {
      events: newEvents,
      pens: pens,
      wireMagic: "pb3",
      wpWinPositions: [
        {},
        {
          apPoint: 6,
          ahHorPos: 20,
          avVerPos: 100,
          rcRows: 2,
          ccCols: 40,
        },
      ],
      wsWinStyles: [
        {},
        {
          juJustifCode: 2, //center, lines of a dual subtitle differ in length
        },
        {
          mhModeHint: 2,
          juJustifCode: 1, //rtl
          sdScrollDir: 3,
        },
      ],
    };
  }

  // Both tracks are cut at different places, and auto-generated translations
  // leave some lines empty. So every translated line goes to the source line it
  // overlaps most, and source lines that share one translation become one cue.
  static mergeSubtitles(sub1, sub2) {
    var getEnd = (line) => line.tStartMs + line.dDurationMs;
    // both lists are in time order, so lines that already ended are skipped
    var createFinder = (candidates) => {
      var first = 0;
      return (line) => {
        while (candidates[first] && getEnd(candidates[first]) <= line.tStartMs) {
          first++;
        }
        var best = null;
        var bestOverlap = 0;
        for (var i = first; candidates[i]?.tStartMs < getEnd(line); i++) {
          var overlap =
            Math.min(getEnd(line), getEnd(candidates[i])) -
            Math.max(line.tStartMs, candidates[i].tStartMs);
          if (overlap > bestOverlap) {
            bestOverlap = overlap;
            best = candidates[i];
          }
        }
        return best;
      };
    };
    var findSource = createFinder(sub1.events);
    var findTarget = createFinder(sub2.events);

    var targetMap = new Map();
    for (var target of sub2.events) {
      var source = findSource(target);
      if (source) {
        targetMap.set(source, [...(targetMap.get(source) || []), target]);
      }
    }

    var cues = [];
    for (var event of sub1.events) {
      var targets = targetMap.get(event) || [findTarget(event)];
      var text = this.joinTargetText(targets.filter(Boolean));
      var prev = cues[cues.length - 1];
      var sameText = prev && (!text || !prev.text || text == prev.text);
      if (sameText && this.isJoinable(prev.event, event)) {
        prev.text = prev.text || text;
        prev.event.segs.push({ utf8: " " }, ...event.segs);
        prev.event.dDurationMs = getEnd(event) - prev.event.tStartMs;
      } else {
        cues.push({ event, text });
      }
    }
    for (var cue of cues) {
      if (cue.text) {
        cue.event.segs.push({ utf8: "\n" + cue.text });
      }
    }
    return { ...sub1, events: cues.map((cue) => cue.event) };
  }
  static getEventText(event) {
    return event.segs.map((s) => s.utf8).join("");
  }
  // a cue split by splitNestedEvent repeats its lines
  static joinTargetText(targets) {
    var texts = targets.map((target) => this.getEventText(target));
    if (texts.length < 2) return texts[0] || "";
    return [...new Set(texts.flatMap((text) => text.split("\n")))].join(" ");
  }
  static isJoinable(prev, next) {
    var prevText = this.getEventText(prev);
    var nextText = this.getEventText(next);
    return (
      next.tStartMs - (prev.tStartMs + prev.dDurationMs) < 500 &&
      next.tStartMs + next.dDurationMs - prev.tStartMs <= 8000 &&
      prevText.length + nextText.length <= 120 &&
      !prevText.split("\n").some((line) => nextText.split("\n").includes(line))
    );
  }
  // metadata getter ===============================
  static isVideoUrl(url) {
    return this.isShorts(url) || this.isEmbed(url) || this.isMainVideoUrl(url);
  }
  static isMainVideoUrl(url) {
    return url.includes(`${this.baseUrl}/watch`);
  }
  static isShorts(url) {
    return url.includes(`${this.baseUrl}/shorts`);
  }
  static isEmbed(url) {
    return url.includes(`${this.baseUrl}/embed`);
  }
  // playlist and live embeds name no video in their url
  static isEmbedWithoutId(url) {
    return (
      this.isEmbed(url) &&
      ["", undefined, "videoseries", "live_stream"].includes(
        this.getVideoId(url)
      )
    );
  }
  static getVideoId(url) {
    return this.getUrlParam(url)?.["v"] || this.getUrlParam(url)?.[2]; //2 for shorts and embed
  }
  static guessSubtitleLang(url, subtitle) {
    var param = this.getUrlParam(url);
    return param?.["tlang"] || param?.["lang"];
  }

  static async guessVideoLang(url) {
    var tlang;
    var v = this.getVideoId(url);
    var metaData = await this.getYoutubeMetaDataCached(v);
    var captionMeta =
      metaData?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    // get auto generated lang
    var captionAsr = captionMeta?.filter((sub) => sub.kind);
    // several auto-generated tracks can be listed (#372): prefer the one that
    // belongs to the video's default audio track instead of whichever is first
    var tracklist = metaData?.captions?.playerCaptionsTracklistRenderer;
    var audioTrack = tracklist?.audioTracks?.[tracklist?.defaultAudioTrackIndex ?? 0];
    // a dubbed video lists the tracks of every dub for each audio track, with
    // the original language first
    var audioAsr = audioTrack?.captionTrackIndices
      ?.map((index) => captionMeta?.[index])
      .filter((sub) => sub?.kind);
    // no auto-generated track: only pick a language the video really has
    var manualCaption =
      captionMeta?.find((sub) => isSameLanguage(sub.languageCode, "en")) ||
      captionMeta?.find(
        (sub) =>
          !isSameLanguage(sub.languageCode, this.setting["translateTarget"])
      ) ||
      captionMeta?.[0];
    var lang = (audioAsr?.[0] || captionAsr?.[0] || manualCaption)
      ?.languageCode;
    // get target lang if targetsinglesub setting
    if (this.setting["detectSubtitle"] == "targetsinglesub") {
      // youtube labels its tracks with the base code (pt), so an exact match
      // against a regional target (pt-BR) would translate a track we already have
      var caption = captionMeta?.filter((sub) =>
        isSameLanguage(sub.languageCode, this.setting["translateTarget"])
      );
      lang = caption?.[0]?.languageCode || lang;
      tlang = !isSameLanguage(lang, this.setting["translateTarget"])
        ? { languageCode: this.setting["translateTarget"] }
        : "";
    }
    return {
      lang: lang || "en",
      tlang,
    };
  }

  static getYoutubeMetaDataMemo = memoize(this.getYoutubeMetaData, {
    promise: true,
  });
  static async getYoutubeMetaDataCached(videoId) {
    var metaData = await this.getYoutubeMetaDataMemo(videoId);
    if (!metaData?.videoDetails) {
      this.getYoutubeMetaDataMemo.delete(videoId);
    }
    return metaData;
  }

  static async getYoutubeMetaData(videoId) {
    // the player already holds the metadata of the video it is showing
    for (var player of $(this.playerApiSelector).get()) {
      var response = player.getPlayerResponse?.();
      if (response?.videoDetails?.videoId == videoId && response?.captions) {
        return response;
      }
    }
    // use global variable
    if (window?.ytInitialPlayerResponse?.videoDetails?.videoId == videoId) {
      return window.ytInitialPlayerResponse;
    }
    var metadata = await this.getYoutubeMetaDataFromAPI(videoId);
    if (metadata?.captions) {
      return metadata;
    }
    var metadata = await this.getYoutubeMetaDataFromWatch(videoId);
    return metadata;
  }

  static async getYoutubeMetaDataFromWatch(videoId) {
    try {
      var res = await fetch(`${this.baseUrl}/watch?v=${videoId}`);
      var resText = await res.text();
      var matches = resText.match(
        /ytInitialPlayerResponse\s*=\s*({.+?})\s*;\s*(?:var\s+meta|<\/script|\n)/
      );
      var json = JSON.parse(matches[1]);
      return json;
    } catch (error) {
      return {};
    }
  }

  static async getYoutubeMetaDataFromAPI(videoId) {
    // https://github.com/timelens/timelens-youtube/issues/2
    try {
      let fetch_data = await fetch(
        `${this.baseUrl}/youtubei/v1/player?key=${window.yt.config_.INNERTUBE_API_KEY}`,
        {
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({
            videoId: videoId,
            context: {
              client: {
                clientName: window.yt.config_.INNERTUBE_CLIENT_NAME,
                clientVersion: window.yt.config_.INNERTUBE_CLIENT_VERSION,
              },
            },
          }),
          method: "POST",
        }
      );
      var json = await fetch_data.json();
      return json;
    } catch (error) {
      return {};
    }
  }
}
