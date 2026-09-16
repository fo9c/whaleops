export function ModelResultHeader({ title, summary, children }) {
  return <header className="model-result-header">
    <div className="model-result-heading">
      <h2>{title}</h2>
      <span className="model-result-summary" title={summary}>{summary}</span>
    </div>
    <div className="developer-head-actions model-result-actions">{children}</div>
  </header>;
}
