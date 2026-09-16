// Shared heading anatomy for the business video tools.
export function VideoWorkspaceHeading({ icon: Icon, title, description, intro = false, as: Tag = 'div', className = '' }) {
  return <Tag className={`video-workspace-heading${intro ? ' video-workspace-intro' : ''} ${className}`}>
    <span className="video-workspace-heading-icon" aria-hidden="true"><Icon/></span>
    <div className="video-workspace-heading-copy"><h2>{title}</h2>{description && <p>{description}</p>}</div>
  </Tag>;
}
