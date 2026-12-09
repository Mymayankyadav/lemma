import {ExternalLink} from 'lucide-react';
import {useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {lifeHttpUrl} from '../../data/life/prefill';
import {isFlagOn} from '../../flags';
import {Sheet} from '../../ui/v8';
import {httpUrl} from './web/collections';
import './web/life.css';

type LinkProps = {
  url: string | null | undefined;
  children: ReactNode;
  className?: string;
  target?: string;
  rel?: string;
  onConfirm?: () => void;
};

export function LifeWorkspaceLink({url, ...props}: LinkProps) {
  if (!isFlagOn('v8Look')) {
    const href = httpUrl(url ?? null);
    return href ? <a href={href} className={props.className} target={props.target ?? '_blank'}
      rel={props.rel ?? 'noreferrer'}>{props.children}</a> : <>{props.children}</>;
  }
  const href = typeof url === 'string' && lifeHttpUrl(url);
  return href ? <GuardedLink {...props} key={href} href={href}/> : <>{props.children}</>;
}

function GuardedLink({href, children, className, target = '_blank', rel = 'noopener noreferrer', onConfirm}: Omit<LinkProps, 'url'> & {href: string}) {
  const [checking, setChecking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const anchor = useRef<HTMLAnchorElement>(null);
  const host = new URL(href).host;

  function open() {
    // A real anchor click reaches the enclosing workspace handler, also in a React portal.
    const link = anchor.current;
    if (link) {
      link.click();
      onConfirm?.();
    }
    setChecking(false);
  }

  return <>
    <button type="button" ref={trigger} aria-haspopup="dialog" onClick={() => setChecking(true)}
      className={['v8-control', 'life-workspace-link', className].filter(Boolean).join(' ')}>
      <span>{children}<bdi dir="ltr" className="life-link-host">{host}</bdi></span>
      <ExternalLink size={16} aria-hidden="true"/>
    </button>
    {checking && createPortal(<Sheet open onClose={() => setChecking(false)} title="Open external link"
      initialDetent="peek" returnTarget={() => trigger.current} primary={{label: 'Open link', onClick: open}}>
      <p>Destination <bdi dir="ltr" className="life-link-destination">{host}</bdi></p>
      <a ref={anchor} href={href} target={target} rel={rel} hidden/>
    </Sheet>, document.body)}
  </>;
}
