import { History } from "lucide-react";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";

export function ModelResultHeader({ title, summary, children }) {
  return <header className="model-result-header">
    <VideoWorkspaceHeading icon={History} title={title} description={summary}/>
    <div className="developer-head-actions model-result-actions">{children}</div>
  </header>;
}
