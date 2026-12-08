import type {ReactNode} from 'react';
import {type LucideIcon} from 'lucide-react';
import {Link} from 'react-router';
import {useOnline} from '../../ui/v7/savedCopy';

export function useLifeOffline() {
  return !useOnline();
}

export function LifeStatus({icon: Icon, tone = 'neutral', children}: {
  icon: LucideIcon;
  tone?: 'attention' | 'positive' | 'neutral';
  children: ReactNode;
}) {
  return <span className="life-v8-status" data-tone={tone}>
    <Icon size={14} aria-hidden="true"/>
    <span>{children}</span>
  </span>;
}

type EmptyAction = {label: string} & ({to: string} | {onClick: () => void});

export function LifeEmpty({title, detail, action}: {title: string; detail?: string; action: EmptyAction}) {
  return <div className="life-v8-empty">
    <strong>{title}</strong>
    {detail && <p>{detail}</p>}
    {'to' in action
      ? <Link className="v8-control v8-action-button" to={action.to}>{action.label}</Link>
      : <button type="button" className="v8-control v8-action-button" onClick={action.onClick}>{action.label}</button>}
  </div>;
}
