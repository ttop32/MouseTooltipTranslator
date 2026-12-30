// no dom here: jquery is replaced by the few calls getPlayerApi relies on
let players = [];
jest.mock("jquery", () => {
  const wrap = (list) => ({
    get: (i) => (i === undefined ? list : list[i]),
    filter: (fn) => wrap(list.filter((ele, i) => fn(i, ele))),
    each: (fn) => list.forEach((ele, i) => fn(i, ele)),
    find: () => wrap(list.map((ele) => ele.video)),
  });
  return { __esModule: true, default: () => wrap(mockPlayers()) };
});
const mockPlayers = () => players;

global.window = global.window || { location: { href: "https://example.com" } };
const Youtube = require("../src/subtitle/youtube.js").default;

const url = (id) => `https://www.youtube.com/watch?v=${id}`;
const tracks = (...list) => ({
  captions: {
    playerCaptionsTracklistRenderer: {
      captionTracks: list.map((code) =>
        code.startsWith("asr:")
          ? { kind: "asr", languageCode: code.slice(4) }
          : { languageCode: code }
      ),
    },
  },
});

function addPlayer(videoId) {
  const player = {
    videoId,
    video: { readyState: 4 },
    getVideoData: () => ({ video_id: player.videoId }),
    loadModule: jest.fn(),
    setOption: jest.fn(),
  };
  players.push(player);
  return player;
}
const langs = (player) =>
  player.setOption.mock.calls
    .filter(([, key]) => key === "track")
    .map(([, , value]) => value.languageCode);

describe("youtube caption language", () => {
  let meta;
  beforeEach(() => {
    players = [];
    meta = {};
    Youtube.setting = { detectSubtitle: "dualsub", translateTarget: "ko" };
    jest.spyOn(Youtube, "interceptCaption").mockResolvedValue();
    jest.spyOn(Youtube, "waitRandom").mockResolvedValue();
    jest
      .spyOn(Youtube, "getYoutubeMetaDataCached")
      .mockImplementation(async (id) => meta[id]);
  });
  afterEach(() => jest.restoreAllMocks());

  test("a slow previous video never overrides the current one", async () => {
    const player = addPlayer("B");
    let resolveA;
    meta.A = new Promise((resolve) => (resolveA = resolve));
    meta.B = tracks("asr:ja");
    player.videoId = "A";
    const first = Youtube.activateCaption(url("A"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    player.videoId = "B";
    const second = Youtube.activateCaption(url("B"));
    resolveA(tracks("asr:es"));
    await Promise.all([first, second]);
    expect(langs(player)).toEqual(["ja"]);
  });

  test("waits for the player to show the video and skips other players", async () => {
    const other = addPlayer("preview");
    const player = addPlayer("old");
    meta.B = tracks("asr:ja");
    const run = Youtube.activateCaption(url("B"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(langs(player)).toEqual([]);
    player.videoId = "B";
    await run;
    expect(langs(player)).toEqual(["ja"]);
    expect(langs(other)).toEqual([]);
  });

  test.each(["/videoseries?list=PL1", "?listType=playlist&list=PL1", "/live_stream?channel=C1"])(
    "turns captions on for embed%s, which has no video id",
    async (path) => {
      const player = addPlayer("C");
      meta.C = tracks("asr:ja");
      Youtube.activateCaption(`https://www.youtube.com/embed${path}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(langs(player)).toEqual(["ja"]);
    }
  );

  test("without auto-generated captions picks a track that exists", async () => {
    meta = {
      ja: tracks("ko", "ja"),
      en: tracks("ja", "en-US"),
      ko: tracks("ko"),
      none: {},
    };
    const guess = async (id) => (await Youtube.guessVideoLang(url(id))).lang;
    expect(await guess("ja")).toBe("ja");
    expect(await guess("en")).toBe("en-US");
    expect(await guess("ko")).toBe("ko");
    expect(await guess("none")).toBe("en");
  });

  test("a dubbed video keeps its original language", async () => {
    meta.dub = tracks("asr:nl-NL", "asr:de-DE", "en", "asr:en", "asr:ko");
    const list = meta.dub.captions.playerCaptionsTracklistRenderer;
    list.audioTracks = [{ captionTrackIndices: [2, 3, 0, 1, 4] }];
    list.defaultAudioTrackIndex = 0;
    expect((await Youtube.guessVideoLang(url("dub"))).lang).toBe("en");
  });

  test("a translated track counts as its translated language", () => {
    const sub = "https://www.youtube.com/api/timedtext?v=A&lang=en";
    expect(Youtube.guessSubtitleLang(sub)).toBe("en");
    expect(Youtube.guessSubtitleLang(`${sub}&tlang=ko`)).toBe("ko");
  });
});
