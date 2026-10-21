export class RecordSaveError extends Error {
  constructor(cause) {
    super("内容已保留，但记录尚未保存。请重试保存后继续。", { cause });
    this.name = "RecordSaveError";
  }
}

// Serialize snapshots per record, but only the newest revision may update the UI.
// A failed save never invokes generation and never discards its result snapshot.
export function createRecordSaveQueue({ save, onState = () => {}, onSaved = () => {} }) {
  const entries = new Map();
  function enqueue(record) {
    let entry = entries.get(record.id);
    if (!entry) {
      entry = { revision: 0, chain: Promise.resolve(), snapshot: record };
      entries.set(record.id, entry);
    }
    const revision = ++entry.revision;
    entry.snapshot = record;
    entry.status = "saving";
    entry.error = null;
    onState(record.id, { status: "saving", snapshot: record });
    entry.chain = entry.chain.then(async () => {
      if (entries.get(record.id) !== entry) return;
      try {
        const saved = await save(record);
        if (entries.get(record.id) !== entry || entry.revision !== revision) return;
        entry.status = "saved";
        entry.snapshot = saved;
        onSaved(saved);
        onState(record.id, { status: "saved" });
      } catch (error) {
        if (entries.get(record.id) !== entry || entry.revision !== revision) return;
        entry.status = "error";
        entry.error = error;
        onState(record.id, { status: "error", snapshot: record, error });
      }
    });
    return entry.chain;
  }
  async function flush(id) {
    const entry = entries.get(id);
    if (!entry) return;
    let pending;
    do {
      pending = entry.chain;
      await pending;
    } while (entries.get(id) === entry && entry.chain !== pending);
    if (entries.get(id) === entry && entry.status === "error") throw new RecordSaveError(entry.error);
  }
  return {
    enqueue,
    flush,
    retry(id) {
      const entry = entries.get(id);
      if (entry && entry.status === "error") enqueue(entry.snapshot);
      return flush(id);
    },
    remove(id) { entries.delete(id); },
    state(id) { return entries.get(id)?.status; },
  };
}

export function digitalHumanVideoPatch(run) {
  const status = String(run.taskStatus || "UNKNOWN").toUpperCase();
  const videoUrl = run.archivedVideoUrl || run.videoUrl || "";
  return {
    videoRunId: run.id, videoTaskId: run.taskId, videoTaskStatus: status,
    videoUrl, archivedVideoUrl: run.archivedVideoUrl || "",
    videoMediaMissing: status === "SUCCEEDED" && !videoUrl,
    status: status === "SUCCEEDED" ? "completed" : ["FAILED", "SUBMIT_FAILED", "CANCELED", "CANCELLED"].includes(status) ? "failed" : "video-generating",
    errorStage: ["FAILED", "SUBMIT_FAILED", "CANCELED", "CANCELLED"].includes(status) ? "video" : "",
    error: run.errorMessage || "", videoErrorCode: run.errorCode || "",
  };
}

export function hasUnresolvedVideo(record) {
  return Boolean(record.videoRunId || record.videoTaskId || ["submitting", "submitted", "uncertain"].includes(record.videoSubmissionState))
    && !["FAILED", "SUBMIT_FAILED", "CANCELED", "CANCELLED"].includes(String(record.videoTaskStatus || "").toUpperCase());
}
