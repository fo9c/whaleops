// Keep provider diagnostics and billing status intact; normalize the user-facing outcome.
export function audioResultStatus(run) {
  const noWords = run?.taskStatus === "failed" && (
    run.errorCode === "ASR_RESPONSE_HAVE_NO_WORDS" ||
    (!run.errorCode && /\bASR_RESPONSE_HAVE_NO_WORDS\b/.test(run.errorMessage || ""))
  );
  return noWords ? "completed" : run?.taskStatus;
}

export const EMPTY_AUDIO_TRANSCRIPT = "识别已完成，未识别到可转写的人声语音，本次未提取到文字。";
