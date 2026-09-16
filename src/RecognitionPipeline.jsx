import { useId } from "react";
import { Check, LoaderCircle } from "lucide-react";
import "./recognition-pipeline.css";

// Presentation only: each workspace retains ownership of its real task state.
export function RecognitionPipeline({ steps, activeStep = "", completedSteps = [], progress = 0 }) {
  const headingId = useId();
  const completed = new Set(completedSteps);
  return <section className="recognition-pipeline" aria-labelledby={headingId}>
    <header className="recognition-pipeline-header"><h3 id={headingId}>识别链路</h3><small>不是平均切分</small></header>
    <ol className="recognition-pipeline-steps">
      {steps.map(([key, title, detail], index) => {
        const active = activeStep === key;
        const done = completed.has(key);
        const state = active ? "active" : done ? "done" : "idle";
        return <li className="recognition-pipeline-step" data-state={state} aria-current={active ? "step" : undefined} key={key}>
          <span className="recognition-pipeline-marker" aria-hidden="true">{active ? <LoaderCircle className="recognition-pipeline-spinner"/> : done ? <Check/> : index + 1}</span>
          <span className="recognition-pipeline-copy"><b className="recognition-pipeline-title">{title}</b><small className="recognition-pipeline-detail">{detail}{active ? ` · ${progress}%` : ""}</small></span>
        </li>;
      })}
    </ol>
  </section>;
}
