export const VISIBLE_VIDEO_TASK_STATUSES = new Set([
  "SUBMITTING",
  "PENDING",
  "RUNNING",
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
  "UNKNOWN",
  "SUBMIT_FAILED",
]);

function timestamp(value) {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function newestRecord(left, right) {
  const leftUpdated = timestamp(left?.updatedAt || left?.createdAt);
  const rightUpdated = timestamp(right?.updatedAt || right?.createdAt);
  return rightUpdated >= leftUpdated ? right : left;
}

export function newestFirst(items) {
  return [...(items || [])].sort((left, right) => {
    const timeDifference = timestamp(right?.createdAt) - timestamp(left?.createdAt);
    if (timeDifference) return timeDifference;
    return String(right?.id || "").localeCompare(String(left?.id || ""));
  });
}

export function visibleVideoTasks({ pendingSubmission, lastRun, runs, assetRunIds }) {
  const completedRunIds = assetRunIds instanceof Set ? assetRunIds : new Set(assetRunIds || []);
  const deletedOutputRunIds = new Set();
  const byId = new Map();
  for (const run of [pendingSubmission, lastRun, ...(runs || [])]) {
    if (run?.id && run.outputDeleted && run.taskStatus === "SUCCEEDED") deletedOutputRunIds.add(run.id);
    if (!run?.id || completedRunIds.has(run.id) || !VISIBLE_VIDEO_TASK_STATUSES.has(run.taskStatus)) continue;
    byId.set(run.id, byId.has(run.id) ? newestRecord(byId.get(run.id), run) : run);
  }
  return newestFirst([...byId.values()].filter((run) => !(run.taskStatus === "SUCCEEDED" && deletedOutputRunIds.has(run.id))));
}
