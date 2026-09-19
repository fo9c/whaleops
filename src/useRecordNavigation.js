import { useEffect, useRef } from "react";

export function requireNavigableRecord(payload) {
  const record = payload?.record || payload?.project || payload;
  if (payload?.recordDeleted || record?.recordDeleted) {
    throw Object.assign(new Error("该作品已从历史删除，原有素材与账单仍保留"), { code: "RECORD_DELETED" });
  }
  return record;
}

// A source link opens a saved record once. It never starts or retries production.
export function useRecordNavigation(request, openRecord, { busy = false, ready = true, notify } = {}) {
  const handled = useRef(null);
  const latest = useRef({ openRecord, busy, notify });
  latest.current = { openRecord, busy, notify };
  const id = request?.id;
  const nonce = request?.nonce ?? id;
  useEffect(() => {
    if (!id || !ready) return undefined;
    const key = JSON.stringify([id, nonce]);
    if (handled.current === key) return undefined;
    const controller = new AbortController();
    queueMicrotask(async () => {
      if (controller.signal.aborted || handled.current === key) return;
      handled.current = key;
      if (latest.current.busy) {
        latest.current.notify?.("当前操作尚未完成，请完成后再次打开所属作品");
        return;
      }
      try {
        await latest.current.openRecord(id, { signal: controller.signal, isCurrent: () => !controller.signal.aborted });
      } catch (error) {
        if (!controller.signal.aborted) latest.current.notify?.(`所属作品读取失败：${error.message || "记录不可用"}`);
      }
    });
    return () => controller.abort();
  }, [id, nonce, ready]);
}
