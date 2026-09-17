import { useId } from "react";
import { AlertTriangle, Check, LoaderCircle } from "lucide-react";
import "./recognition-pipeline.css";

// Presentation only: each workspace retains ownership of its real task state.
export function RecognitionPipeline({ steps, activeStep = "", completedSteps = [], progress = 0, failedStep = "", title = "识别链路", hint = "不是平均切分", showStepProgress = true }) {
  const headingId = useId();
  const completed = new Set(completedSteps);
  return <section className="recognition-pipeline" aria-labelledby={headingId}>
    <header className="recognition-pipeline-header"><h3 id={headingId}>{title}</h3><small>{hint}</small></header>
    <ol className="recognition-pipeline-steps">
      {steps.map(([key, title, detail], index) => {
        const active = activeStep === key;
        const done = completed.has(key);
        const failed = failedStep === key;
        const state = failed ? "failed" : active ? "active" : done ? "done" : "idle";
        return <li className="recognition-pipeline-step" data-state={state} aria-current={active ? "step" : undefined} key={key}>
          <span className="recognition-pipeline-marker" aria-hidden="true">{failed ? <AlertTriangle/> : active ? <LoaderCircle className="recognition-pipeline-spinner"/> : done ? <Check/> : index + 1}</span>
          <span className="recognition-pipeline-copy"><b className="recognition-pipeline-title">{title}</b><small className="recognition-pipeline-detail">{detail}{active && showStepProgress ? ` · ${progress}%` : ""}</small></span>
        </li>;
      })}
    </ol>
  </section>;
}
