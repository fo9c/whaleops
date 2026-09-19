import { RecognitionPipeline } from "./RecognitionPipeline.jsx";
import { recognitionDisplayStage, SHOT_RECOGNITION_LABELS, SHOT_RECOGNITION_STEPS } from "./shot-recognition-progress.js";
import "./shot-recognition-progress.css";

export function ShotRecognitionProgress({ state, completedHint = "提示词已就绪，可在右侧查看和复制", showHint = true }) {
  const { status, percent, sampleCount } = state;
  const stage = recognitionDisplayStage(state.stage);
  const running = status === "running";
  const doneCount = status === "completed" ? SHOT_RECOGNITION_STEPS.length : Math.max(0, SHOT_RECOGNITION_STEPS.findIndex(([key]) => key === stage));
  const steps = SHOT_RECOGNITION_STEPS.map(([key, title, detail]) => [key, running && stage === key ? SHOT_RECOGNITION_LABELS[key] : title, detail]);
  const shownPercent = status === "completed" ? 100 : Math.min(98, Math.floor(percent));
  const hint = status === "completed" ? completedHint
    : status === "failed" ? "本次识别未完成，请查看提示后重试"
    : !running ? ""
    : percent >= 90 ? "仍在处理中，完成后会自动显示结果"
    : sampleCount ? "参考近期处理耗时估算，实际完成后到 100%"
    : "根据视频与处理步骤估算，实际完成后到 100%";
  return <div className="shot-recognition-progress" data-status={status}>
    <RecognitionPipeline steps={steps} activeStep={running ? stage : ""} failedStep={status === "failed" ? stage : ""} completedSteps={SHOT_RECOGNITION_STEPS.slice(0, doneCount).map(([key]) => key)} title="识别流程" hint="3 个步骤" showStepProgress={false}/>
    <div className="shot-progress-summary"><span>{status === "completed" ? "识别完成" : status === "failed" ? "识别已停止" : "预计进度"}</span><b>{shownPercent}%</b></div>
    <div className="shot-progress-track" role="progressbar" aria-label="预计识别进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={shownPercent} aria-valuetext={status === "completed" ? "识别完成，100%" : status === "failed" ? `识别未完成，停止于预计 ${shownPercent}%` : `预计 ${shownPercent}%，不代表实际完成比例`}><span style={{ width: `${percent}%` }}/></div>
    {showHint && hint && <p className="shot-progress-hint" role="status">{hint}</p>}
  </div>;
}
