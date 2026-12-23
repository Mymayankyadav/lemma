import {LinePage} from '../../../app/line/Page';
import {openBar} from '../../../app/line/barText';
import {IconButton, KolamLine} from '../../../ui/line';
import {dateOf, number} from '../../../ui/line/words';
import {daysApart} from './dayThings';
import {weekday} from './dayRows';
import {restSentence} from './restDay';
import type {TodayProps} from './Today';
import './list.css';

export function NoPlan({facts,actions}:TodayProps) {
  const date = dateOf(facts.now,facts.zone);
  const distance = facts.exam ? daysApart(date,facts.exam.date) : Infinity;
  const when = distance===0?'today':distance===1?'tomorrow':'in '+number(distance,{in:'sentence'})+' days';
  const exam = distance>=0 && distance<=14 ? 'The exam is ' + when + '. ' : '';
  const title = facts.rest ? 'Nothing today. That was the plan.' : 'Nothing is planned yet.';
  const words = facts.rest ? restSentence(facts) : exam + 'One line gives the day its first dot.';
  const ideas = ['25 min' + (facts.firstStep ? ' on '+facts.firstStep.toLowerCase() : ''),
    'two hours' + (facts.exam ? ' for ' + facts.exam.subject.toLowerCase() : ' to study'),'take today off'];
  return <LinePage label="Today" className={'ln-no-plan ln-field ' + (facts.rest ? 'ln-rest-day' : 'ln-first-dot')}
    placeholder={facts.rest?'Only if you want to':'Write one line'}>
    <header><button type="button" onClick={()=>actions.go('/calendar?view=day&date='+date)}>
      {weekday(date)+' '+Number(date.slice(-2))}</button>
      <IconButton label={facts.update?'Settings. A new version is ready':'Settings'} size={24} icon="tune" to="/settings"/></header>
    <div>{facts.rest ? <svg role="img" aria-label="One dot with one loop" width="220" height="220" viewBox="0 0 220 220">
      <circle cx="110" cy="110" r="84" fill="none" stroke="currentColor" strokeWidth="7"/>
      <circle cx="110" cy="110" r="13" fill="var(--ln-gold)"/>
    </svg> : <KolamLine total={5} done={0} unit={70} width={300} height={300} label="Nothing written yet"/>}</div>
    <h1>{title}</h1><p>{words}</p>
    {!facts.rest && <nav aria-label="Start your day">{ideas.map(line=>
      <button type="button" key={line} onClick={()=>openBar(line)}>{line}</button>)}</nav>}
  </LinePage>;
}
