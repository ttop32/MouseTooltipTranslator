// no microphone - state handling of the speech recognition wrapper
let engine;
let speech;
const onText = jest.fn();
const onEnd = jest.fn();
const onError = jest.fn();

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  global.window = {
    SpeechRecognition: class {
      constructor() {
        engine = this;
        this.start = jest.fn();
        this.stop = jest.fn();
      }
    },
  };
  speech = require("../src/speech/index.js");
  speech.initSpeechRecognition(onText, onEnd, onError);
});

test("a stop before onstart is delivered and a second start is ignored", () => {
  speech.startSpeechRecognition();
  speech.startSpeechRecognition();
  speech.stopSpeechRecognition();
  expect(engine.start).toHaveBeenCalledTimes(1);
  expect(engine.stop).toHaveBeenCalledTimes(1);
  engine.onend();
  speech.startSpeechRecognition();
  expect(engine.start).toHaveBeenCalledTimes(2);
});

test("several final results of one event are kept", () => {
  const result = (transcript, isFinal) =>
    Object.assign([{ transcript }], { isFinal });
  engine.onresult({
    resultIndex: 0,
    results: [result("one ", true), result("two", true), result("thr", false)],
  });
  expect(onText.mock.calls).toEqual([
    ["one two", true],
    ["thr", false],
  ]);
});

test("the error reason reaches the caller", () => {
  engine.onerror({ error: "not-allowed" });
  expect(onError).toHaveBeenCalledWith("not-allowed");
});
