import {useLayoutEffect, useRef, useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {useNavigate} from 'react-router';
import type {Reading} from '../../../actions';
import type {ReadInput} from '../../../actions/types';
import {ActionStopped, mayEnter, run} from '../../../actions/run';
import {done} from '../../../app/line/doneCard';
import {getMode} from '../../../data/mode';
import {Field, Row} from '../../../ui/line';
import {recentSession} from '../../../ui/v7/recentScope';
import {describePart} from './readingWords';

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
