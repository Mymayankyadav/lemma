import {useEffect, useState, type ReactNode} from 'react';
import {partMotion} from './motion';
import {Button} from './parts';

type Message = {title: string; text: string};

function State({title, text, failed, action}: Message & {failed?: boolean; action?: ReactNode}) {
  return <section className="ln-state">
    <svg width="150" height="54" viewBox="0 0 150 54" fill="none" stroke="currentColor"
      strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {failed ? <>
        <circle cx="27" cy="27" r="21"/>
        <path d="M62 20l12 14M74 20L62 34M88 20l12 14M100 20L88 34"/>
        <path d="M27 27h.01" strokeWidth="8"/>
      </> : <path d="M12 27h.01M42 27h.01M72 27h.01M102 27h.01M132 27h.01" stroke="var(--ln-dot-quiet)" strokeWidth="8"/>}
    </svg>
    <h2>{title}</h2>
    <p>{text}</p>
    {action}
  </section>;
}

export function Empty(props: Message & {action?: ReactNode}) {
  return <State {...props}/>;
}

export function NotOpened({onRetry, ...message}: Message & {onRetry: () => void}) {
  return <State {...message} failed action={<Button onClick={onRetry}>Try again</Button>}/>;
}

export function Coming({rows, height}: {rows: number; height: number}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const delay = window.setTimeout(() => setVisible(true), 300);
    return () => window.clearTimeout(delay);
  }, []);
  if (!visible || rows <= 0) return null;
  const size = 40 + (rows - 1) * height;
  return <svg role="img" aria-label="More is coming" className="ln-coming" width="44" height={size} viewBox={'0 0 44 ' + size}>
    <path d="M22 0V28" stroke="var(--ln-words)" strokeWidth="2.6" strokeLinecap="round" pathLength={1}
      style={{animation: partMotion('list.tick', 'ln-draw')}}/>
    {Array.from({length: rows}, (_, i) => <circle key={i} cx="22" cy={33 + i * height} r={i ? 4 : 5}
      fill={i ? 'var(--ln-dot-quiet)' : 'var(--ln-loop-dot)'}/>)}
  </svg>;
}
