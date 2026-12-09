import {CircleAlert, WifiOff} from 'lucide-react';
import {useId, type ReactNode} from 'react';
import './components.css';

export function Skeleton({rows = 3, label = 'Loading'}: {rows?: number; label?: string}) {
  return <div className="v8-skeleton" role="status" aria-live="polite">
    <span className="v8-visually-hidden">{label}</span>
    <div aria-hidden="true">
      {Array.from({length: rows}, (_, index) => <div className="v8-skeleton-row" key={index}>
        <span /><span />
      </div>)}
    </div>
  </div>;
}

export interface ProgressRowProps {
  title: ReactNode;
  detail?: ReactNode;
  value?: number;
  onCancel?: () => void;
  background?: boolean;
}

export function ProgressRow({title, detail, value, onCancel, background}: ProgressRowProps) {
  const id = useId();
  const progress = value === undefined || !Number.isFinite(value) ? undefined : Math.min(100, Math.max(0, value));
  return <div className="v8-progress-row">
    <div className="v8-progress-copy">
      <span id={id} className="v8-progress-title">{title}</span>
      {detail && <span className="v8-feedback-detail">{detail}</span>}
      {background && <span className="v8-feedback-detail">Running in background</span>}
      <div className="v8-progress-track" role="progressbar" aria-labelledby={id}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <span style={progress === undefined ? undefined : {inlineSize: `${progress}%`}} />
      </div>
    </div>
    {onCancel && <button type="button" className="v8-control v8-action-button" onClick={onCancel}>Cancel</button>}
  </div>;
}

export interface BannerProps {
  kind: 'offline' | 'error';
  title?: ReactNode;
  detail?: ReactNode;
  onRetry?: () => void;
  children?: ReactNode;
}

export function Banner({kind, title, detail, onRetry, children}: BannerProps) {
  const offline = kind === 'offline';
  const Icon = offline ? WifiOff : CircleAlert;
  return <>
    <div className="v8-banner">
      <div className="v8-banner-status" role="status">
        <span className="v8-icon" aria-hidden="true"><Icon /></span>
        <div>
          <strong>{title ?? (offline ? 'Offline' : 'Could not refresh')}</strong>
          {detail && <div className="v8-feedback-detail">{detail}</div>}
        </div>
      </div>
      {onRetry && <button type="button" className="v8-control v8-action-button" onClick={onRetry}>Retry</button>}
    </div>
    {children}
  </>;
}
