import "./input-card-heading.css";

// Input cards share one anatomy; feature intros and result headers keep their
// separate hierarchy. Description is purpose copy; meta is a short status/count.
export function InputCardHeading({ icon: Icon, number, title, description, meta, actions, variant = "card", as: Tag = "header", className = "" }) {
  const numbered = number !== undefined && number !== null;
  return <Tag className={`input-card-heading${variant === "field" ? " input-card-heading--field" : ""} ${className}`}>
    {(numbered || Icon) && <span className={`input-card-heading-icon${numbered ? " input-card-heading-number" : ""}`} aria-hidden="true">{numbered ? number : <Icon/>}</span>}
    <div className="input-card-heading-copy"><h3>{title}</h3>{description && <p>{description}</p>}</div>
    {(meta || actions) && <div className="input-card-heading-extra">{meta && <small className="input-card-heading-meta">{meta}</small>}{actions}</div>}
  </Tag>;
}
