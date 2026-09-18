import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export function ExpandableCard({ className = '', icon: Icon, title, count, open, onToggle, children }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const isOpen = open ?? expanded;
  return <section className={`expandable-card ${className}${isOpen ? ' is-open' : ''}`}>
    <button type="button" className="expandable-card-heading" aria-expanded={isOpen} aria-controls={id}
      onClick={() => onToggle ? onToggle(!isOpen) : setExpanded(!isOpen)}>
      <span><Icon aria-hidden="true"/>{title}{count != null && <small>{count}</small>}</span>
      <ChevronDown aria-hidden="true"/>
    </button>
    <div className="expandable-card-motion" id={id} inert={!isOpen} aria-hidden={!isOpen}>
      <div className="expandable-card-clip"><div className="expandable-card-content">{children}</div></div>
    </div>
  </section>;
}
