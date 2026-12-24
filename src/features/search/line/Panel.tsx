import {useLayoutEffect,useRef,type CSSProperties,type ReactNode} from 'react';
import {Icon,LineMark} from '../../../ui/line';
import {partMotion} from '../../../ui/line/motion';
import {registerLayer,topLayerElement} from '../../../ui/v7/layers';
import type {Row} from './rows';
import './panel.css';

interface Props {
  label:string;
  pulled:boolean;
  close:() => void;
  pull:(up:boolean) => void;
  children:ReactNode;
  field:ReactNode;
  overlay?:ReactNode;
}

/** The editing group and its field move together. Only the results may scroll away. */
export function Panel({label,pulled,close,pull,children,field,overlay}:Props) {
  const root = useRef<HTMLDivElement>(null);
  const origin = useRef<number|null>(null);
  const latest = useRef({close,pull,pulled});
  useLayoutEffect(() => { latest.current = {close,pull,pulled}; });
  useLayoutEffect(() => {
    const element = root.current!;
    const dismiss = () => latest.current.pulled ? latest.current.pull(false) : latest.current.close();
    const release = registerLayer({role:'S3',element,trigger:null,dismiss});
    const hidden:HTMLElement[] = [];
    for (let node:HTMLElement|null=element;node && node!==document.body;node=node.parentElement) {
      for (const sibling of node.parentElement?.children ?? []) {
        if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert && !sibling.matches('script,style,[aria-live]')) {
          sibling.inert = true;
          hidden.push(sibling);
        }
      }
    }
    const key = (event:KeyboardEvent) => {
      if (topLayerElement() !== element) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        dismiss();
      }
      if (event.key !== 'Tab') return;
      const buttons = [...element.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],textarea,input:not(:disabled)')]
        .filter(button => !button.hidden && button.getClientRects().length);
      const i = buttons.findIndex(button => document.activeElement===button);
      if (i===-1 || i===(event.shiftKey ? 0 : buttons.length-1)) {
        event.preventDefault();
        buttons.at(event.shiftKey ? -1 : 0)?.focus();
      }
    };
    document.addEventListener('keydown',key,true);
    return () => {
      document.removeEventListener('keydown',key,true);
      for (const sibling of hidden) sibling.inert = false;
      release(false);
    };
  },[]);
  return <div className="ln-writing" data-pulled={pulled || undefined} ref={root}>
    <div aria-hidden="true" className="ln-writing-shade" onMouseDown={event => event.preventDefault()} onClick={close}/>
    {overlay}
    <div hidden={!!overlay} role="group" aria-label={label} className="ln-writing-panel"
      style={{
        animation:partMotion('bar.open','ln-writing-in'),
        '--ln-write-type':partMotion('bar.type','ln-writing-type'),
        '--ln-write-word':partMotion('word','ln-writing-word'),
      } as CSSProperties}
      onMouseDown={event => {
        const target = event.target as HTMLElement;
        if (!target.closest('input,textarea,.ln-bar')) event.preventDefault();
      }}>
      <div className="ln-writing-edge" aria-hidden="true"
        onPointerDown={event => {origin.current=event.clientY;event.currentTarget.setPointerCapture(event.pointerId);}}
        onPointerCancel={() => {origin.current=null;}}
        onPointerUp={event => {
          if (origin.current===null) return;
          const delta = event.clientY-origin.current;
          origin.current = null;
          if (delta < -32) pull(true);
          else if (delta > 32) pulled ? pull(false) : close();
        }}/>
      {children}
      <div className="ln-writing-field">{field}</div>
    </div>
  </div>;
}

export function RowButton({row,onPick,active,detail=false}:{row:Row;onPick:(row:Row) => void;active?:boolean;detail?:boolean}) {
  return <button type="button" className="ln-write-row" data-active={active||undefined}
    onClick={() => onPick(row)} disabled={row.id==='provider' && !row.button}>
    <span className="ln-write-sign" data-warm={row.warm||undefined}>
      {row.id==='provider' && !row.button ? <svg width="34" height="12" viewBox="0 0 34 12" aria-hidden="true">
        <path d="M0 6H5" stroke="currentColor" strokeLinecap="round" strokeWidth="2.2"/>
        <circle cx="8" cy="6" r="2.8" fill="var(--ln-loop-dot)"/>
        {[18,28].map(x => <circle cx={x} key={x} cy="6" r="2.2" fill="var(--ln-switch-off)"/>)}
      </svg> : row.icon==='assistant' ? <LineMark size={26}/> : <Icon name={row.icon} size={23}/>}
    </span>
    <span><strong>{row.title}</strong>{detail && row.detail && <small>{row.detail}</small>}</span>
    {row.end && <small>{row.end}</small>}
  </button>;
}

export function Chips({values,write,go}:{values:readonly string[];write:(line:string) => void;go?:()=>void}) {
  return <div className="ln-write-chips">
    {go&&<button type="button" className="ln-write-go" onClick={go}><b>/</b> Go to</button>}
    {values.map(line => <button type="button" key={line} onClick={() => write(line)}>{line}</button>)}</div>;
}
