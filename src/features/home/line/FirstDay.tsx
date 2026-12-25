import {LinePage} from '../../../app/line/Page';
import {openBar} from '../../../app/line/barText';
import {IconButton,KolamLine} from '../../../ui/line';
import {dateOf} from '../../../ui/line/words';
import {weekday} from './dayRows';
import type {TodayProps} from './Today';
import './list.css';
import './morning.css';

export function firstIdeas(money:boolean){
  return [
    {line:'seminar at 8 tonight',href:'/calendar'},
    money?{line:'chai 40 cash',href:'/money'}:{line:'buy graph paper friday',href:'/tasks'},
    {line:'teach me compactness',href:'/study'},
  ];
}

export function FirstDay({facts,actions,money,write=openBar}:TodayProps&{money:boolean;write?:(text:string)=>boolean}){
  const date=dateOf(facts.now,facts.zone);
  return <LinePage className="ln-first-day ln-no-plan ln-first-dot ln-field" label="Today" placeholder="Write one line">
    <header><button type="button" onClick={()=>actions.go('/calendar?view=day&date='+date)}>
      {weekday(date)+' '+Number(date.slice(-2))}</button>
      <IconButton label="Settings" size={24} icon="tune" to="/settings"/></header>
    <div><KolamLine total={5} done={0} unit={70} width={300} height={300} label="Nothing written yet"/></div>
    <h1>One line gives the day its first dot.</h1>
    <p>Say what’s on your mind, what you spent, or what you want to learn. Lemma works out the rest.</p>
    <nav aria-label="Start your day">{firstIdeas(money).map(({line,href})=>
      <button type="button" key={line} onClick={()=>{if(!write(line))actions.go(href);}}>{line}</button>)}</nav>
  </LinePage>;
}
