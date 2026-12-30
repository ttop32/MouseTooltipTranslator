// OpenAI-compatible Neural TTS engine:
// Works with OpenAI TTS (https://api.openai.com/v1), local Kokoro-FastAPI
// (http://localhost:8880/v1), Speaches, LocalAI, and any server implementing
// POST /audio/speech returning audio/mpeg (or wav/ogg).

import EngineTTS from "./engine_base.js";

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + chunkSize)
    );
  }
  return btoa(binary);
}

export default class NeuralTTS extends EngineTTS {
  static async playTTSEngine(
    text,
    voice,
    lang,
    rate,
    volume,
    timestamp,
    setting = {}
  ) {
    const endpoint = (setting["neuralTtsEndpoint"] || "").replace(/\/$/, "");
    if (!endpoint) {
      throw new Error("Neural TTS endpoint is not configured");
    }

    const apiKey = setting["neuralTtsApiKey"] || "";
    const model = setting["neuralTtsModel"] || "kokoro";
    const selectedVoice = voice || setting["neuralTtsVoice"] || "af_heart";
    const clampedSpeed = Math.min(4.0, Math.max(0.25, Number(rate) || 1.0));

    const headers = { "Content-Type": "application/json" };
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    const response = await fetch(`${endpoint}/audio/speech`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        input: text,
        voice: selectedVoice,
        response_format: "mp3",
        speed: clampedSpeed,
      }),
    });

    if (!response.ok) {
      throw new Error(`Neural TTS request failed with HTTP ${response.status}`);
    }

    const contentType = response.headers.get("content-type") || "audio/mpeg";
    if (/json|text\//i.test(contentType)) {
      throw new Error(`Neural TTS returned ${contentType} instead of audio`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const base64 = arrayBufferToBase64(arrayBuffer);
    const dataUrl = `data:${contentType.split(";")[0]};base64,${base64}`;

    // Playback rate is already applied by the Neural TTS server, so play at 1.0x
    await this.playAudioOffscreen(dataUrl, 1.0, volume, timestamp);
  }
}
