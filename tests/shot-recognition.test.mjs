import test from "node:test";
import assert from "node:assert/strict";
import { inspectSourceVideo, recognizeSourceVideo, recoverSourceFrames } from "../src/shot-recognition.js";

function browserHarness(t, respond, videoOptions = {}) {
  const originals = { document: globalThis.document, fetch: globalThis.fetch, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  const videos = [];
  const canvases = [];
  const requests = [];
  const revoked = [];
  class SourceVideo extends EventTarget {
    duration = videoOptions.duration ?? 2;
    videoWidth = videoOptions.videoWidth ?? 1920;
    videoHeight = videoOptions.videoHeight ?? 1080;
    readyState = 0;
    error = videoOptions.mediaErrorCode ? { code: videoOptions.mediaErrorCode } : null;
    time = 0;
    seeks = [];
    get currentTime() { return this.time; }
    set currentTime(value) {
      this.time = value;
      this.seeks.push(value);
      setTimeout(() => this.dispatchEvent(new Event("seeked")), 1);
    }
    load() {
      if (!this.src) return;
      queueMicrotask(() => {
        if (videoOptions.loadError) {
          this.dispatchEvent(new Event("error"));
          return;
        }
        this.readyState = 2;
        this.dispatchEvent(new Event("loadedmetadata"));
        this.dispatchEvent(new Event("loadeddata"));
      });
    }
    pause() { this.paused = true; }
    removeAttribute(name) { if (name === "src") this.src = ""; }
  }
  globalThis.document = {
    createElement(tag) {
      if (tag === "video") {
        const video = new SourceVideo();
        videos.push(video);
        return video;
      }
      assert.equal(tag, "canvas");
      const canvas = {
        getContext() { return context; },
        toDataURL() { return `data:image/jpeg;base64,${Buffer.from(String(context.video.currentTime)).toString("base64")}`; },
      };
      const context = {
        drawImage(video) { this.video = video; },
        getImageData() {
          // Exactly one real visual transition at one second, not five
          // uniform samples: black first shot, white second shot.
          const data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
          if (this.video.currentTime >= 1) data.fill(255);
          return { data };
        },
      };
      canvases.push(canvas);
      return canvas;
    },
  };
  URL.createObjectURL = () => `blob:source-${videos.length}`;
  URL.revokeObjectURL = url => revoked.push(url);
  globalThis.fetch = async (path, options) => {
    requests.push({ path, options });
    const payload = await respond(path, options);
    return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  t.after(() => {
    if (originals.document === undefined) delete globalThis.document;
    else globalThis.document = originals.document;
    globalThis.fetch = originals.fetch;
    URL.createObjectURL = originals.create;
    URL.revokeObjectURL = originals.revoke;
  });
  return { videos, canvases, requests, revoked };
}

const sourceFile = () => new File(["video bytes"], "原视频.mp4", { type: "video/mp4" });
const speech = {
  id: "speech-1", taskStatus: "completed", transcriptText: "先讲痛点，再展示产品。",
  segments: [{ start: .1, end: .9, text: "先讲痛点，" }, { start: 1.1, end: 1.9, text: "再展示产品。" }],
};

test("source selection reads metadata without extracting frames or making model requests", async t => {
  const browser = browserHarness(t, () => { throw new Error("selection must stay local"); });
  const source = await inspectSourceVideo(sourceFile());
  assert.deepEqual(source, { duration: 2, width: 1920, height: 1080 });
  assert.equal(browser.requests.length, 0);
  assert.equal(browser.canvases.length, 0);
  assert.deepEqual(browser.videos[0].seeks, []);
  assert.equal(browser.videos[0].src, "");
  assert.equal(browser.revoked.length, 1);
});

test("source selection explains an unsupported video-track codec instead of reporting a vague metadata failure", async t => {
  browserHarness(t, () => { throw new Error("selection must stay local"); }, { loadError: true, mediaErrorCode: 4 });
  await assert.rejects(inspectSourceVideo(sourceFile()), error => {
    assert.equal(error.code, "VIDEO_TRACK_UNSUPPORTED");
    assert.equal(error.mediaErrorCode, 4);
    assert.match(error.message, /H\.265\/HEVC/);
    assert.match(error.message, /H\.264\/AVC \+ AAC/);
    return true;
  });
});

test("source selection identifies the audio-only browser result when video dimensions stay empty", async t => {
  browserHarness(t, () => { throw new Error("selection must stay local"); }, { videoWidth: 0, videoHeight: 0 });
  await assert.rejects(inspectSourceVideo(sourceFile()), error => {
    assert.equal(error.code, "VIDEO_TRACK_UNSUPPORTED");
    assert.match(error.message, /只读取到了音频/);
    assert.match(error.message, /剪映/);
    return true;
  });
});

test("missing archived frames recover at saved positions without repeating recognition or making network requests", async t => {
  const browser = browserHarness(t, () => { throw new Error("recovery must be free and local"); });
  const shots = [
    { id: "shot-2", time: 1.4, start: 1, end: 2, text: "保留已识别文案" },
    { id: "shot-1", start: 0, end: 1 },
  ];
  const frames = await recoverSourceFrames({ file: sourceFile(), shots });
  assert.deepEqual(frames.map(({ id, time }) => ({ id, time })), [{ id: "shot-2", time: 1.4 }, { id: "shot-1", time: .5 }]);
  assert.equal(frames[0].text, "保留已识别文案");
  assert.ok(frames.every(frame => frame.frame.startsWith("data:image/jpeg;base64,")));
  assert.deepEqual(browser.videos[0].seeks, [1.4, .5], "must visit only saved positions instead of scanning the video");
  assert.equal(browser.requests.length, 0);
  assert.equal(browser.videos[0].src, "");
  assert.equal(browser.revoked.length, 1);
  assert.equal(shots[0].frame, undefined, "saved evidence is not mutated");
});

test("canceling free frame recovery during a seek releases the decoder and skips remaining frames", async t => {
  const browser = browserHarness(t, () => { throw new Error("recovery must not call a model"); });
  await assert.rejects(recoverSourceFrames({
    file: sourceFile(), shots: [{ id: "shot-1", time: .5 }, { id: "shot-2", time: 1.5 }],
    valid: () => !browser.videos.some(video => video.seeks.length > 0),
  }), { name: "AbortError" });
  assert.deepEqual(browser.videos[0].seeks, [.5]);
  assert.equal(browser.requests.length, 0);
  assert.equal(browser.videos[0].src, "");
  assert.equal(browser.revoked.length, 1);
});

test("shared recognition submits real cut-aligned frames and timestamped speech using its own decoder", async t => {
  let submitted;
  const browser = browserHarness(t, (path, options) => {
    if (path === "/api/audio/transcriptions") return { run: speech };
    assert.equal(path, "/api/shot-timeline/analyze");
    submitted = JSON.parse(options.body);
    return { replicaPrompt: "两个真实镜头", sections: [{ id: "section-1" }], providerCallCount: 2 };
  });
  const recognized = await recognizeSourceVideo({ file: sourceFile(), source: { duration: 30, width: 1, height: 1 }, visionModel: "visual-model", textModel: "text-model", asrModel: "asr-model" });
  assert.equal(submitted.duration, 2, "fresh metadata supersedes stale stored metadata");
  assert.equal(submitted.width, 1920);
  assert.equal(submitted.visionModel, "visual-model");
  assert.equal(submitted.textModel, "text-model");
  assert.equal(submitted.model, undefined);
  assert.deepEqual(submitted.shots.map(({ start, end, transcript }) => ({ start, end, transcript })), [
    { start: 0, end: 1, transcript: "先讲痛点，" },
    { start: 1, end: 2, transcript: "再展示产品。" },
  ]);
  assert.ok(submitted.shots.every(shot => shot.frame.startsWith("data:image/jpeg;base64,")));
  assert.equal(recognized.transcriptionRunId, "speech-1");
  assert.equal(recognized.transcript, speech.transcriptText);
  assert.equal(recognized.scanRate, 8);
  assert.equal(recognized.warning, "");
  assert.equal(browser.videos.length, 1);
  assert.equal(browser.videos[0].src, "");
  assert.equal(browser.revoked.length, 1);
  assert.ok(browser.requests[0].options.body instanceof File, "video upload remains binary");
});

test("ASR rejection during scanning is handled immediately and remains a visible evidence warning", async t => {
  const unhandled = [];
  const onUnhandled = error => unhandled.push(error);
  process.on("unhandledRejection", onUnhandled);
  t.after(() => process.removeListener("unhandledRejection", onUnhandled));
  const browser = browserHarness(t, path => {
    if (path === "/api/audio/transcriptions") throw new Error("没有音轨");
    return { replicaPrompt: "仅根据画面", sections: [] };
  });
  const result = await recognizeSourceVideo({ file: sourceFile(), model: "visual-model", asrModel: "asr-model" });
  assert.match(result.warning, /语音证据不可用：没有音轨/);
  assert.equal(result.transcript, "");
  assert.ok(result.shots.every(shot => shot.text === ""));
  assert.deepEqual(unhandled, []);
  assert.equal(browser.requests.length, 2);
  assert.equal(browser.revoked.length, 1);
});

test("history-backed recognition submits archive identity and original timed evidence without extra model calls", async t => {
  let submitted;
  const browser = browserHarness(t, (path, options) => {
    if (path === "/api/audio/transcriptions") return { run: speech };
    submitted = JSON.parse(options.body);
    return { replicaPrompt: "已归档提示词", sections: [], recordId: submitted.recordId };
  });
  const recordId = "563cc3d9-3c7e-459d-b1c3-119dd02dba22";
  const result = await recognizeSourceVideo({ file: sourceFile(), model: "visual-model", asrModel: "asr-model", recordId });
  assert.equal(submitted.recordId, recordId);
  assert.equal(submitted.transcriptionRunId, speech.id);
  assert.equal(submitted.transcript, speech.transcriptText);
  assert.deepEqual(submitted.transcriptSegments.map(({start, end, text}) => ({start, end, text})), speech.segments);
  assert.equal(submitted.scanRate, 8);
  assert.equal(submitted.warning, "");
  assert.ok(submitted.shots.every(shot => Number.isFinite(shot.time) && Number.isInteger(shot.index)));
  assert.equal(result.analysis.recordId, recordId);
  assert.equal(browser.requests.length, 2, "archival metadata never causes extra model calls");
});

test("history-backed recognition retains the speech failure warning instead of inventing a transcript", async t => {
  let submitted;
  browserHarness(t, (path, options) => {
    if (path === "/api/audio/transcriptions") throw new Error("当前模板不支持 .mov 文件");
    submitted = JSON.parse(options.body);
    return { replicaPrompt: "仅根据真实画面", sections: [] };
  });
  await recognizeSourceVideo({ file: sourceFile(), model: "visual-model", asrModel: "asr-model", recordId: "563cc3d9-3c7e-459d-b1c3-119dd02dba22" });
  assert.match(submitted.warning, /语音证据不可用.*\.mov/);
  assert.equal(submitted.transcript, "");
  assert.deepEqual(submitted.transcriptSegments, []);
  assert.equal(submitted.transcriptionRunId, "");
});

test("cancellation stops scanning and pending ASR transport, releases its video, and skips visual billing", async t => {
  const controller = new AbortController();
  let uploadAborted = false;
  const browser = browserHarness(t, (path, options) => {
    assert.equal(path, "/api/audio/transcriptions");
    return new Promise((resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        uploadAborted = true;
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    });
  });
  await assert.rejects(recognizeSourceVideo({
    file: sourceFile(), model: "visual-model", asrModel: "asr-model", signal: controller.signal,
    onProgress: (stage, progress) => { if (stage === "scanning" && progress >= 20) controller.abort(); },
  }), { name: "AbortError" });
  assert.equal(uploadAborted, true);
  assert.equal(browser.requests.length, 1);
  assert.equal(browser.videos[0].src, "");
  assert.equal(browser.revoked.length, 1);
});
