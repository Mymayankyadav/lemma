import {Said} from './Say';
import {useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {useNavigate} from 'react-router';
import type {Reading} from '../../../actions';
import {partMotion} from '../../../ui/line/motion';
import type {ReadInput} from '../../../actions/types';
import {ActionStopped, mayEnter, run} from '../../../actions/run';
import {done} from '../../../app/line/doneCard';
import {getMode} from '../../../data/mode';
import {Field, Row, Icon} from '../../../ui/line';
import {recentSession} from '../../../ui/v7/recentScope';
import {describePart, type preview, type PreviewInput} from './readingWords';
import {RowButton} from './Panel';
import type {Row as Option} from './rows';

type Input = {
  reading: Reading; context: ReadInput; session: string; visible: boolean; clear: () => void;
};

/** An explicit command stays first on the aim page. Selecting the second
 * reading changes only the preview, never the text or the day plan. */
export function usePageReading({reading,context,session,visible,clear}:Input) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [picked, pick] = useState<string>();
  const [shown, show] = useState<string>();
  const [busy, wait] = useState(false);
  const pending = useRef(false);
  const current = useRef('');
  const {line,parts,offers} = reading;
  const offer = offers.find(part => part.action === 'todayAim');
  const primary = parts[0];
  const part = visible && (picked === line && offer ? offer :
    primary?.action === 'todayAim' || primary?.action === 'morningLength' ? primary : undefined);
  const key = part ? JSON.stringify([session,context.page,part.action,line]) : '';
  useLayoutEffect(() => {
    current.current = key;
    if (!key) return;
    const timer = window.setTimeout(() => show(key),120);
    return () => { current.current=''; window.clearTimeout(timer); show(undefined); };
  }, [key]);
  useLayoutEffect(() => { pick(undefined); }, [context.page,session,line,visible]);

  if (!part) {
    const alternative = visible && offer &&
      <Row title={describePart(offer,context).title} onClick={() => pick(line)}/>;
    return {alternative};
  }
  const words = describePart(part,context);
  const disabled = busy || !!part.asks.length || !!words.disabled || shown !== key;
  const allowEnter = !disabled && mayEnter({...reading,kind:'steps',parts:[part],rest:''});
  const active = () => recentSession() === session;
  const fail = (error:unknown) => {
    if (active()) done({title:error instanceof ActionStopped ? error.says : 'This day changed. Open it again.',fault:true});
  };
  const submit = async () => {
    if (disabled || pending.current || current.current !== key || !active()) return;
    pending.current=true;
    wait(true);
    let closeAim = false;
    try {
      const result = await run(part,{
        zone:context.zone, text:line, current:active, online:getMode() === 'demo' || navigator.onLine,
        getLocation:() => current.current === key ? context.page : '',
        navigate:to => {closeAim = to === '/';},
        invalidate:keys => { for (const name of keys) void client.invalidateQueries({queryKey:[name]}); },
      });
      if (!active()) return;
      if (current.current === key) {
        clear();
        if (closeAim) void navigate('/',{replace:true,state:{lineBack:true}});
      }
      const undo = result.undo;
      done({title:result.title, onUndo:undo ? () => { void undo().catch(fail); } : undefined});
    } catch (error) { fail(error); }
    finally { pending.current=false; wait(false); }
  };
  const panel = shown === key && <div className="ln-write-scroll">
    <Field colour="tint"><Row title={words.title} sub={words.warning}/></Field>
  </div>;
  return {bar:{label:words.title,button:words.button,panel,disabled,allowEnter,submit}};
}

export type Preview = ReturnType<typeof preview>;
export type ReadRow = Preview['rows'][number];
export type ExtraRow = Option & {pick?:()=>void};
export type ReadingFault = {title:string;detail:string};

type ReadingProps = {
  view:Preview; input:PreviewInput; extras:readonly ExtraRow[];
  fault?:ReadingFault; omit:(index:number)=>void; change:(index:number,field:string)=>void;
  choices?:ReactNode; before?:ReactNode;
};

function Progress({at,total}:{at:number;total:number}) {
  const n=Math.max(1,Math.min(6,total));
  const step=Math.min(n-1,Math.max(0,at-1));
  return <svg aria-hidden="true" width="90" height="44" viewBox="0 0 90 44">
    {Array.from({length:n},(_,i)=>{
      const x=17+i*Math.min(28,56/Math.max(1,n-1));
      return <g key={i} transform={'translate('+x+' 22)'}>
        {i<step && <circle r="11.25" fill="none" stroke="currentColor" strokeWidth="3.4"/>}
        <circle r={i===step?6:3.2} fill={i>step?'var(--ln-brick-quiet)':'var(--ln-marigold)'}/>
      </g>;
    })}
  </svg>;
}

function OnePart({row,input,change}:{row:ReadRow;input:PreviewInput;change:ReadingProps['change']}) {
  const {part,tone,title,detail,amount,until,warning,chips,index} = row;
  const path=part.action==='timerStart' ? part.values.path : undefined;
  const progress=path?.step && input.progress?.[path.slug+'/'+path.step.code];
  return <div className="ln-one-part" data-tone={tone}>
    {chips ? <>
      <div className="ln-reading-pair"><strong>{title}</strong>{detail && <span>{detail}</span>}</div>
      <div className="ln-reading-chips">{chips.map(chip=>
        <button type="button" key={chip.field} data-missing={chip.missing||undefined} onClick={()=>change(index,chip.field)}>
          <Icon name="down" size={19}/>{chip.label}
        </button>)}</div>
    </> : <>
      <div className="ln-reading-name">
        <div><strong>{title}</strong>{detail && <small>{detail}</small>}</div>
        {progress && <Progress {...progress}/>}
      </div>
      {amount && <div className="ln-reading-pair" data-clock=""><strong>{amount}</strong>
        <span key={until} style={{animation:partMotion('day.minute','ln-writing-back')}}>{until}</span></div>}
    </>}
    {warning && <div className="ln-reading-warning">{warning}</div>}
  </div>;
}

export function ReadingView({view,input,extras,fault,omit,change,choices,before}:ReadingProps) {
  const {rows,selected} = view;
  const pasted = selected.source==='pasted' && rows.length>=2;
  const many = rows.length>1;
  return <div className="ln-write-scroll ln-read-panel">
    {choices || (selected.source==='said' ? <Said/> : pasted ? <div className="ln-reading-head">
      <h2>{rows.length===3?'Three':rows.length===2?'Two':rows.length} steps from your text</h2>
      <p>Nothing runs before you say yes.</p>
    </div> : (before || extras.length>0) && <div className="ln-reading-options">
      {before}
      {extras.map(row=>row.pick ? <RowButton key={row.id} row={row} onPick={row.pick} detail/> :
        <Row key={row.id} title={row.title} sub={row.detail}/>)}
    </div>)}
    {fault ? <div role="alert" className="ln-reading-fault" data-tone="hibiscus-pale">
      <strong>{fault.title}</strong><span>{fault.detail}</span>
    </div> : many ? rows.map(({tone,index,omitted,title,detail})=>
      <div className="ln-read-part" key={index} data-omitted={omitted||undefined} data-tone={tone}>
        <strong>{title}</strong><span>{detail}</span>
        <button type="button" aria-label={omitted?'Bring this one back':'Leave this one out'} onClick={()=>omit(index)}>
          {omitted?<span/>:<Icon name="close"/>}
        </button>
      </div>) : rows[0] && <OnePart row={rows[0]} input={input} change={change}/>}
  </div>;
}
