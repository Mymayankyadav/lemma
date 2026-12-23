import {useState} from 'react';
import {LinePage} from '../../../app/line/Page';
import {Button,IconButton} from '../../../ui/line';
import {partMotion} from '../../../ui/line/motion';
import {clock,length} from '../../../ui/line/words';
import {answers,visibleClosing,type Choice,type CloseRow,type FirstTomorrow} from './closeLines';
import {weekday} from './dayRows';
import './close.css';

export const aimQuestion='What should you understand by tomorrow night?';
type Facts={date:string;zone:string;rows:CloseRow[];tomorrow?:FirstTomorrow;aim:string;error?:string;busy?:boolean};
type Actions={back:()=>void;edit:()=>void;change:()=>void;finish:()=>void;choose:(row:CloseRow,choice:Choice)=>void};

export function CloseView({facts,actions}:{facts:Facts;actions:Actions}){
  const {date,zone,rows,tomorrow,aim,error,busy}=facts;
  const [expanded,expand]=useState(false);
  const [changed,set]=useState('');
  const {visible,more}=visibleClosing(rows,expanded);
  const title='Close '+weekday(date);
  const count=rows.length;
  return <LinePage className="ln-close" label={title} scene="night">
    <header>
      <IconButton icon="close" size={26} label="Close" disabled={busy} onClick={actions.back}/>
      <div><h1>{title}</h1>
      <span>{count?count+(count===1?' loose end':' loose ends')+', then tomorrow':'Nothing is loose'}</span></div>
    </header>
    {visible.map(row=><section key={row.key}>
      <h2>{row.end.title}</h2><span>{row.note}</span>
      <div role="group" aria-label={row.end.title} className="ln-close-choices">
        {row.choices.map(choice=><button key={choice} type="button" aria-pressed={row.choice===choice} disabled={busy}
          style={changed===row.key&&row.choice===choice?{animation:partMotion('close.on','ln-close-choice')}:undefined}
          onClick={()=>{set(row.key);actions.choose(row,choice);}}>{answers[choice]}</button>)}
      </div>
      {error===row.key&&<p role="alert">That one didn’t go through</p>}
    </section>)}
    {more>0&&<div className="ln-close-more"><strong>{more} more, all to tomorrow</strong>
      <Button kind="outline" onClick={()=>expand(true)}>Look</Button></div>}
    <section className="ln-close-next">
      <div><h2>Tomorrow opens with</h2>
        {tomorrow&&!tomorrow.suggested&&<button type="button" disabled={busy} onClick={actions.change}>Change</button>}</div>
      {tomorrow?<div className="ln-close-first">
        {tomorrow.startsAt&&<strong>{clock(tomorrow.startsAt,{zone})}</strong>}
        <span>{tomorrow.title}{tomorrow.minutes?', '+length(tomorrow.minutes):''}</span>
      </div>:<div><span>Nothing is planned yet</span><Button kind="outline" to="/calendar?plan=tomorrow">Plan tomorrow</Button></div>}
      {tomorrow?.suggested&&<span>A suggestion</span>}
    </section>
    <div className="ln-close-aim">
      <span>{aimQuestion}</span>
      <div><strong>{aim||'Say it in your own words'}</strong>
        <IconButton label="Change your answer" icon="pencil" size={24} disabled={busy} onClick={actions.edit}/></div>
    </div>
    <footer>
      {error==='close'&&<p role="alert">That one didn’t go through</p>}
      <Button grow disabled={busy} onClick={actions.finish}>{error?'Try again':'Close the day'}</Button>
    </footer>
  </LinePage>;
}
