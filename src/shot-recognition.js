import { apiRequest, createClientId } from "./api.js";
import { normalizeTranscriptSegments } from "./video-breakdown-asr.js";
import { alignTranscriptToShots, detectShotBoundaries, limitShotBoundaries, representativeFrameTime, selectTimelineAsrModel, shotScanRate } from "./shot-timeline.js";

function cancellationError() {
  const error = new Error("识别已取消");
  error.name = "AbortError";
  return error;
}

const VIDEO_TRACK_DECODE_MESSAGE = "当前设备无法解码该视频的画面。视频轨可能使用 H.265/HEVC、HDR 或 10-bit 编码；请在剪映中重新导出为 MP4（H.264/AVC + AAC、SDR）后重试。";
const AUDIO_ONLY_DECODE_MESSAGE = "当前设备只读取到了音频，无法解码视频画面。视频轨可能使用 H.265/HEVC、HDR 或 10-bit 编码；请在剪映中重新导出为 MP4（H.264/AVC + AAC、SDR）后重试。";

function videoDecodeError(video, { audioOnly = false } = {}) {
  const error = new Error(audioOnly ? AUDIO_ONLY_DECODE_MESSAGE : VIDEO_TRACK_DECODE_MESSAGE);
  error.code = "VIDEO_TRACK_UNSUPPORTED";
  error.mediaErrorCode = Number(video?.error?.code) || null;
  return error;
}

function recognitionScope({ signal, valid } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const check = () => {
    if (signal?.aborted || (valid && !valid())) abort();
    if (controller.signal.aborted) throw cancellationError();
  };
  signal?.addEventListener("abort", abort, { once: true });
  const watcher = valid ? setInterval(() => { if (!valid()) abort(); }, 150) : null;
  return {
    signal: controller.signal,
    check,
    dispose() {
      abort();
      if (watcher) clearInterval(watcher);
      signal?.removeEventListener("abort", abort);
    },
  };
}

function waitForVideo(video, eventName, ready, scope, start) {
  scope.check();
  if (ready()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      video.removeEventListener(eventName, onReady);
      video.removeEventListener("error", onError);
      scope.signal.removeEventListener("abort", onAbort);
      error ? reject(error) : resolve();
    };
    const onReady = () => finish();
    const onError = () => finish(videoDecodeError(video));
    const onAbort = () => finish(cancellationError());
    const timer = setTimeout(() => finish(new Error("视频解码超时")), 15000);
    video.addEventListener(eventName, onReady, { once: true });
    video.addEventListener("error", onError, { once: true });
    scope.signal.addEventListener("abort", onAbort, { once: true });
    try { start?.(); } catch (error) { finish(error); }
  });
}

async function openSourceVideo(file, scope, decodeFrames = false) {
  scope.check();
  if (!file) throw new Error("请先上传原视频");
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  video.preload = decodeFrames ? "auto" : "metadata";
  video.muted = true;
  video.playsInline = true;
  const dispose = () => {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  };
  try {
    await waitForVideo(video, "loadedmetadata", () => video.readyState >= 1, scope, () => {
      video.src = url;
      video.load();
    });
    scope.check();
    const source = { duration: Number(video.duration), width: Number(video.videoWidth), height: Number(video.videoHeight) };
    if (!Number.isFinite(source.duration) || source.duration <= 0) throw new Error("无法读取视频时长，文件可能不完整或容器格式异常，请检查后重试。");
    if (source.width <= 0 || source.height <= 0) throw videoDecodeError(video, { audioOnly: true });
    if (decodeFrames) await waitForVideo(video, "loadeddata", () => video.readyState >= 2, scope);
    return { video, source, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

// Upload selection reads metadata only. No frames, records, or model calls are
// created until the caller explicitly starts recognizeSourceVideo.
export async function inspectSourceVideo(file, options = {}) {
  const scope = recognitionScope(options);
  let decoder;
  try {
    decoder = await openSourceVideo(file, scope);
    return decoder.source;
  } finally {
    decoder?.dispose();
    scope.dispose();
  }
}

// Recover only previously identified evidence positions. This deliberately does
// not scan for new cuts or make ASR/visual model calls after an archive failure.
export async function recoverSourceFrames({ file, shots, valid, signal }) {
  if (!Array.isArray(shots)) throw new Error("缺少需要恢复的镜头位置");
  if (!shots.length) return [];
  const scope = recognitionScope({ valid, signal });
  let decoder;
  try {
    decoder = await openSourceVideo(file, scope, true);
    const { video, source } = decoder;
    const scale = Math.min(1, 720 / source.width, 720 / source.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round(source.width * scale));
    canvas.height = Math.max(2, Math.round(source.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境无法恢复镜头画面");
    const frames = [];
    for (const shot of shots) {
      scope.check();
      const hasTime = shot?.time != null && Number.isFinite(Number(shot.time));
      const hasInterval = shot?.start != null && shot?.end != null
        && Number.isFinite(Number(shot.start)) && Number.isFinite(Number(shot.end))
        && Number(shot.start) >= 0 && Number(shot.end) > Number(shot.start)
        && Number(shot.end) <= source.duration + .03;
      if (!hasTime && !hasInterval) throw new Error("已保存的镜头缺少有效时间位置，请重新上传正确的原视频");
      const time = hasTime ? Number(shot.time) : representativeFrameTime(Number(shot.start), Number(shot.end), source.duration);
      if (time < 0 || time > source.duration + .03) throw new Error("原视频与已保存的镜头时间不一致，请重新上传正确的原视频");
      await waitForSeek(video, time, scope);
      scope.check();
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push({ ...shot, time, frame: canvas.toDataURL("image/jpeg", .78) });
    }
    return frames;
  } finally {
    decoder?.dispose();
    scope.dispose();
  }
}

function waitForSeek(video, time, scope) {
  const target = Math.max(0, Math.min(video.duration - .03, time));
  return waitForVideo(video, "seeked", () => video.readyState >= 2 && Math.abs(video.currentTime - target) < .025, scope, () => { video.currentTime = target; });
}

function signature(context, width, height) {
  const pixels = context.getImageData(0, 0, width, height).data;
  const result = [];
  for (let row = 0; row < 12; row += 1) {
    for (let column = 0; column < 20; column += 1) {
      const x = Math.min(width - 1, Math.floor((column + .5) * width / 20));
      const y = Math.min(height - 1, Math.floor((row + .5) * height / 12));
      const offset = (y * width + x) * 4;
      result.push(pixels[offset] / 255, pixels[offset + 1] / 255, pixels[offset + 2] / 255);
    }
  }
  return result;
}

// Breakdown evidence is coverage-first, unlike the cut-oriented remake scan.
// Keep real measured cuts and add measured sampling boundaries so a continuous
// shot still supplies evidence from the beginning, middle, and end of the clip.
export function breakdownEvidenceBoundaries(boundaries, samples, duration, maxShots = 120) {
  const limit = Math.max(1, Math.min(120, Math.floor(Number(maxShots) || 120)));
  const positions = (Array.isArray(samples) ? samples : []).map(item => Number(item.time)).filter(Number.isFinite);
  const cuts = (Array.isArray(boundaries) ? boundaries : []).filter(value => Number.isFinite(value) && value > 0 && value < duration);
  if (!positions.length) return [0, ...[...new Set(cuts)].sort((left, right) => left - right).slice(0, limit - 1), duration];
  const desired = Math.min(limit, Math.max(1, Math.ceil(duration / 5)));
  const covered = [];
  for (let index = 1; index < desired; index += 1) {
    const target = duration * index / desired;
    const measured = positions.reduce((best, value) => Math.abs(value - target) < Math.abs(best - target) ? value : best, positions[0]);
    if (measured > 0 && measured < duration) covered.push(measured);
  }
  const score = new Map((Array.isArray(samples) ? samples : []).map(item => [Number(item.time), Number(item.difference) || 0]));
  const selected = [...new Set(covered)];
  for (const cut of cuts.sort((left, right) => (score.get(right) || 0) - (score.get(left) || 0))) {
    if (selected.length >= limit - 1) break;
    if (selected.every(value => Math.abs(value - cut) >= .08)) selected.push(cut);
  }
  return [0, ...selected.sort((left, right) => left - right), duration];
}

// A separate decoder never seeks or remounts the user's visible player. This
// function is local-only: no ASR, model request, record creation, or billing.
export async function scanBreakdownEvidence(file, { signal, valid, onProgress } = {}) {
  const scope = recognitionScope({ signal, valid });
  let decoder;
  try {
    decoder = await openSourceVideo(file, scope, true);
    const scanned = await scanEveryShot(decoder.video, decoder.source.duration, (stage, progress) => {
      scope.check();
      onProgress?.({ stage, progress });
    }, scope, { coverage: true, maxSamples: 1200 });
    scope.check();
    return { shots: scanned.frames, scanRate: scanned.rate, source: decoder.source };
  } finally {
    decoder?.dispose();
    scope.dispose();
  }
}

async function scanEveryShot(video, duration, update, scope, scanOptions = {}) {
  const rate = scanOptions.maxSamples ? Math.min(shotScanRate(duration), (scanOptions.maxSamples - 1) / duration) : shotScanRate(duration);
  const sampleCount = Math.max(2, Math.ceil(duration * rate) + 1);
  const canvas = document.createElement("canvas");
  canvas.width = 240;
  canvas.height = Math.max(108, Math.round(240 * video.videoHeight / Math.max(1, video.videoWidth)));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("当前环境无法读取视频画面");
  const samples = [];
  let previous;
  for (let index = 0; index < sampleCount; index += 1) {
    scope.check();
    const time = Math.min(Math.max(0, duration - .03), index / rate);
    await waitForSeek(video, time, scope);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const current = signature(context, canvas.width, canvas.height);
    const difference = previous ? previous.reduce((sum, value, pixel) => sum + Math.abs(value - current[pixel]), 0) / previous.length : 0;
    samples.push({ time, difference });
    previous = current;
    update("scanning", Math.round((index + 1) / sampleCount * 100));
  }
  const detected = detectShotBoundaries(samples, duration);
  const boundaries = scanOptions.coverage
    ? breakdownEvidenceBoundaries(detected, samples, duration, 120)
    : limitShotBoundaries(detected, samples, 120);
  const scale = Math.min(1, 720 / video.videoWidth, 720 / video.videoHeight);
  canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
  const frames = [];
  update("keyframes", 0);
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    scope.check();
    const start = boundaries[index];
    const end = boundaries[index + 1];
    const time = representativeFrameTime(start, end, duration);
    await waitForSeek(video, time, scope);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    frames.push({ id: `shot-${index + 1}`, index: index + 1, start, end, time,
      ...(scanOptions.coverage ? { boundarySource: detected.includes(start) ? "local-visual-change" : "local-coverage-sample" } : {}),
      frame: canvas.toDataURL("image/jpeg", .78) });
    update("keyframes", Math.round((index + 1) / (boundaries.length - 1) * 100));
  }
  return { boundaries, frames, rate };
}

function pause(ms, scope) {
  scope.check();
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(cancellationError()); };
    const timer = setTimeout(() => { scope.signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    scope.signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function request(path, options, scope, timeoutMs = 20000) {
  scope.check();
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; abort(); }, timeoutMs);
  scope.signal.addEventListener("abort", abort, { once: true });
  try {
    return await apiRequest(path, { ...options, signal: controller.signal });
  } catch (error) {
    scope.check();
    if (timedOut) throw new Error("识别请求超时，请检查本地服务或网络后重试");
    throw error;
  } finally {
    clearTimeout(timer);
    scope.signal.removeEventListener("abort", abort);
  }
}

async function transcribeVideo(file, duration, asrModel, scope, setRunId, remakeProjectId, workflowType, recordId) {
  let model = asrModel;
  if (!model) {
    const template = await request("/api/tool-templates/audio-transcription", {}, scope);
    const models = template?.tool?.modelGroups?.flatMap(group => group.models || []) || [];
    model = selectTimelineAsrModel(models)?.id;
    if (!model) throw new Error("当前服务未提供支持视频的语音识别模型");
  }
  const payload = await request("/api/audio/transcriptions", {
    method: "POST",
    idempotencyKey: createClientId("asr-"),
    body: file,
    headers: {
      "X-Record-Visibility": "internal",
      "X-Workflow-Type": workflowType || (remakeProjectId ? "one-click-remake-turbo" : "shot-timeline"),
      ...((recordId || remakeProjectId) ? { "X-Parent-Record-Id": recordId || remakeProjectId } : {}),
      ...(remakeProjectId ? { 'X-Remake-Project-Id': remakeProjectId } : {}),
      "Content-Type": file.type || "application/octet-stream",
      "X-Audio-Model": encodeURIComponent(model),
      "X-Audio-Mode": encodeURIComponent("media"),
      "X-Audio-Name": encodeURIComponent(file.name),
      "X-Audio-Size": String(file.size),
      "X-Audio-Duration-Ms": String(Math.round(duration * 1000)),
      "X-Audio-Parameters": encodeURIComponent(JSON.stringify({ language: "zh" })),
    },
  }, scope, 120000);
  let run = payload.run;
  setRunId(run?.id || "");
  for (let attempt = 0; ["queued", "running"].includes(run?.taskStatus) && attempt < 240; attempt += 1) {
    await pause(3000, scope);
    const refreshed = await request(`/api/audio-transcription-runs/${encodeURIComponent(run.id)}/refresh`, { method: "POST" }, scope);
    run = refreshed.run;
  }
  if (run?.taskStatus !== "completed") throw new Error(run?.errorMessage || "语音识别未完成");
  return run;
}

/** Shared real shot/ASR/visual pipeline. Uses its own decoder, never the preview. */
export async function recognizeSourceVideo({ file, source, model, visionModel, textModel, asrModel, workflowType, recordId, remakeProjectId, onProgress, onEvidence, valid, signal }) {
  const scope = recognitionScope({ valid, signal });
  const update = (stage, value) => { scope.check(); onProgress?.(stage, value); };
  let decoder;
  try {
    decoder = await openSourceVideo(file, scope, true);
    // Fresh decoded metadata is authoritative; stored metadata is not allowed
    // to shift ASR time alignment after the employee replaces a source file.
    const media = { ...source, ...decoder.source };
    const { duration, width, height } = media;
    let transcriptionRunId = "";
    update("scanning", 0);
    // Attach both outcomes immediately: ASR may fail before local scanning
    // finishes, and that failure must remain evidence rather than a page error.
    const speechPromise = transcribeVideo(file, duration, asrModel, scope, id => { transcriptionRunId = id; }, remakeProjectId, workflowType, recordId)
      .then(value => ({ value }), error => ({ error }));
    const visual = await scanEveryShot(decoder.video, duration, update, scope);
    scope.check();
    onEvidence?.({ shots: visual.frames, scanRate: visual.rate });
    update("transcribing", 100);
    const speechResult = await speechPromise;
    scope.check();
    const speech = speechResult.value;
    const transcriptSegments = speech ? normalizeTranscriptSegments(speech.segments, duration) : [];
    const transcript = String(speech?.transcriptText || "").trim();
    const shots = alignTranscriptToShots(visual.boundaries, transcriptSegments).map((shot, index) => ({ ...visual.frames[index], ...shot }));
    let warning = speechResult.error ? `语音证据不可用：${speechResult.error.message || "转写失败"}` : "";
    if (transcript && !transcriptSegments.length) warning = "ASR 只返回完整口播，没有句级时间码；系统不会把全文平均分配或伪造到各镜头。";
    else if (!transcript && !warning) warning = "未识别到可用口播，提示词只使用画面与 OCR 证据。";
    onEvidence?.({ shots, scanRate: visual.rate, transcript, transcriptSegments, warning, transcriptionRunId });
    update("analyzing", 0);
    const analysis = await request("/api/shot-timeline/analyze", {
      method: "POST",
      headers: remakeProjectId ? { 'X-Remake-Project-Id': remakeProjectId } : {},
      body: JSON.stringify({
        duration, width, height, transcript,
        // `model` remains a compatibility fallback for older packaged clients.
        ...(model ? { model } : {}),
        ...(visionModel ? { visionModel } : {}),
        ...(textModel ? { textModel } : {}),
        ...(workflowType ? { workflowType } : {}),
        // Archive only this explicitly created history record. Shared remake
        // recognition keeps its existing persistence and billing path.
        ...(recordId ? { recordId, transcriptionRunId, transcriptSegments, warning, scanRate: visual.rate } : {}),
        shots: shots.map(({ id, start, end, time, index, text, frame }) => ({
          id, start, end, transcript: text, frame,
          ...(recordId ? { time, index } : {}),
        })),
      }),
    }, scope, 240000);
    update("synthesizing", 100);
    return { analysis, shots, transcript, transcriptSegments, transcriptionRunId, warning, scanRate: visual.rate };
  } finally {
    decoder?.dispose();
    scope.dispose();
  }
}
