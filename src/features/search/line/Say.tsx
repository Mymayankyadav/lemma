import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {recentSession,recentStorageKey} from '../../../ui/v7/recentScope';
import {Icon,type BarProps} from '../../../ui/line';
import {partMotion} from '../../../ui/line/motion';
import {isFlagOn} from '../../../flags';
import {isMoneyLocked} from '../../money/appLock';

export function spokenExample(page:string) {
  if (/^\/(study|review|p|projects)\b/.test(page)) return 'twenty five minutes, and note a proof with fewer words';
  if (/^\/(calendar|tasks)\b/.test(page)) return 'buy graph paper Friday, and remind me to call the library before six';
  if (isFlagOn('money')&&!isMoneyLocked()) return 'chai forty cash, and remind me to call the library before six';
  return 'twenty five minutes, and remind me to call the library before six';
}

type Props={example:string;close:()=>void;speak:()=>void;type:()=>void};
export function Say({example,close,speak,type}:Props) {
  const title=useRef<HTMLHeadingElement>(null);
  useLayoutEffect(()=>{title.current?.focus();},[]);
  return <div className="ln-say" role="dialog" aria-modal="true" aria-label="Say it, for example"
    style={{animation:partMotion('sheet.up','ln-writing-in')}}>
    <h2 tabIndex={-1} ref={title}>Say it, for example</h2>
    <p>“{example}”</p>
    <p>Android listens, not Lemma. Its window may send the sound to Google. Lemma gets only the words.</p>
    <div>
      <button type="button" onClick={close} aria-label="Close"><Icon name="close" size={27}/></button>
      <button type="button" onClick={speak} aria-label="Speak"><Icon name="mic" size={38}/></button>
      <button type="button" onClick={type} aria-label="Type instead"><Icon name="keyboard" size={27}/></button>
    </div>
  </div>;
}

function firstThree() {
  const key=recentStorageKey('lemma.line.say');
  if (!key) return true;
  try {
    const n=Number(localStorage.getItem(key))||0;
    if (n>=3) return false;
    localStorage.setItem(key,String(n+1));
  } catch { /* Show the explanation whenever the count cannot be saved. */ }
  return true;
}
type Insert=Parameters<NonNullable<BarProps['onSay']>>[0];

/** Keep the actual editing field mounted while the phone listens. A response
 * can be inserted only into the exact line that opened that speech window. */
export function useSay(field:RefObject<HTMLTextAreaElement|null>,page:string,text:string,listen:BarProps['onSay']) {
  const [prompt,show]=useState<{insert:Insert}>();
  const close=()=>{
    show(undefined);
    requestAnimationFrame(()=>field.current?.focus());
  };
  const say:BarProps['onSay']=listen?insert=>{
    if (firstThree()||!text.trim()) show({insert});
    else listen(insert);
  }:undefined;
  const session=recentSession();
  useLayoutEffect(()=>{show(undefined);},[page,text,session]);
  return {say,close,overlay:prompt&&listen?<Say example={spokenExample(page)} close={close} type={close}
    speak={()=>{show(undefined);listen(prompt.insert);}}/>:undefined};
}

export function Said() {
  return <div className="ln-reading-options">
    <div className="ln-write-row"><span className="ln-write-sign"><Icon name="mic" size={23}/></span>
      <span><strong>Android wrote this from your voice</strong><small>Look it over, then press the button</small></span>
    </div>
  </div>;
}
