import type {ButtonHTMLAttributes,MouseEvent,ReactNode} from 'react';
import {Link} from 'react-router';
import {ChevronRight} from 'lucide-react';

export function ListRow({
  lead,
  title,
  meta,
  trailing,
  to,
  onClick,
  "aria-haspopup": hasPopup,
}: {
  lead?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  /** Visual only when the entire row is a button. */
  trailing?: ReactNode;
  to?: string;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  "aria-haspopup"?: ButtonHTMLAttributes<HTMLButtonElement>["aria-haspopup"];
}) {
  const content = <>
    {lead !== undefined && <span className="v7-lead v7-row-lead">{lead}</span>}
    <span className="v7-grow v7-list-copy">
      <span className="v7-label v7-list-title">{title}</span>
      {meta !== undefined && <span className="v7-meta">{meta}</span>}
    </span>
    {trailing ?? <ChevronRight aria-hidden="true" />}
  </>;
  if (to) return <Link className="v7-list-row v7-row v7-row-action v7-target" data-v7-state="row" to={to}>{content}</Link>;
  return onClick
    ? <button className="v7-list-row v7-row v7-row-action" data-v7-state="row" type="button" aria-haspopup={hasPopup} onClick={onClick}>{content}</button>
    : <div className="v7-list-row v7-row">{content}</div>;
}
export function Skeleton({surface="section"}: {surface?: "sheet" | "section"} = {}) {
  return (
    <div className="v7-skeleton" data-loading-surface={surface} onAnimationStart={event=>{if(event.target===event.currentTarget)event.currentTarget.dataset.shownAt=String(performance.now());}} role="status" aria-label="Loading content">
      <span />
      <span />
      <span />
    </div>
  );
}
