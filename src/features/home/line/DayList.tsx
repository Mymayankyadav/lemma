import {useLayoutEffect,useRef, useState} from 'react';
import {useNavigate} from 'react-router';
import {recentSession} from '../../../ui/v7/recentScope';
import {LinePage} from '../../../app/line/Page';
import {Button, Check, Field, IconButton, PageHead} from '../../../ui/line';
import {subjectClass} from '../../../ui/line/subjects';
import {dateOf, number} from '../../../ui/line/words';
import {formatDuration} from '../../../lib/format';
import {dayThings, itemEnd, itemTitle, type DayFacts, type DayThings, type Thing} from './dayThings';
import {oldWords} from './restDay';
import {useDayFacts} from './useDayFacts';
import type {TodayProps} from './Today';
import './list.css';

export function listGroups(facts:DayFacts, projection:DayThings) {
  const groups = {'Now':[] as Thing[], 'Earlier today':[] as Thing[], 'Still to come':[] as Thing[], 'Done':[] as Thing[]};
  const rows = [...projection.things];
  if (facts.held) {
    const {item,index} = facts.held;
    const now = rows.findIndex(r=>r.key===item.key);
    if (now >= 0) rows.splice(now,1);
    rows.splice(index,0,item);
  }
  for (const item of rows) {
    const end = item.until ?? item.at;
    const key = item.state === 'now' ? 'Now' : item.state === 'done' ? 'Done' :
      end && Date.parse(end) <= facts.now ? 'Earlier today' : 'Still to come';
    groups[key].push(item);
  }
  return Object.entries(groups).filter(([,items])=>items.length);
}

export function targets(rows:DayFacts['targets']) {
  return (rows ?? []).filter(t=>t.max>0).map(t => {
    if(t.key==='focus') return {label:'Focus',detail:formatDuration(t.value) + ' of ' + formatDuration(t.max)};
    if(t.key==='practice') {
      const n=t.max-t.value;
      return {label:'Practice',detail:n>0 ? number(n,{in:'sentence'}) + (n===1?' is due':' are due') : 'done'};
    }
    return {label:'Cards',detail:t.value+' of '+t.max};
  });
}

export function ThingRow({facts,actions,item}:TodayProps & {item:Thing}) {
  const down = useRef<number|null>(null);
  const [show,set] = useState(false);
  const held = facts.held?.item.key === item.key;
  const checked = held ? item.state !== 'done' : item.state === 'done';
  const late = item.kind==='task' && item.due && item.due < dateOf(facts.now,facts.zone) && !checked;
  const title = item.kind==='plan' && item.minutes ? item.title+', '+formatDuration(item.minutes) : itemTitle(item);
  const end = item.kind==='task'&&item.second?item.second:itemEnd(item,facts);
  const open = () => actions.go(item.open);
  return <div className="ln-thing-row" data-done={checked || undefined} data-kind={item.kind}
    onPointerDown={e=>{down.current=e.clientX;}} onPointerCancel={()=>{down.current=null;}}
    onPointerUp={e=>{ if (late && down.current!==null && down.current-e.clientX>48) set(true); down.current=null; }}>
    <Check checked={checked} half={item.state==='now'} round label={title} colour={item.subject ? subjectClass(item.subject) : undefined}
      onChange={()=>actions.tick({...item,state:checked?'done':item.state})}/>
    <button type="button" className="ln-thing-name" onClick={open}>{title}{end&&<span>{' '+end}</span>}</button>
    {end && <span>{end}</span>}
    {show && <div><Button small onClick={()=>{set(false);actions.defer?.(item,true);}}>Tomorrow</Button>
      <Button small kind="outline" onClick={()=>{set(false);actions.defer?.(item,false);}}>Not today</Button></div>}
  </div>;
}

export function DayListView({facts,actions}:TodayProps) {
  const projection = dayThings(facts);
  const old = oldWords(facts.old ?? 0), meters = targets(facts.targets);
  const total = projection.total;
  const sub = 'The same ' + total + (total===1?' thing':' things') + ' as the drawing';
  return <LinePage className="ln-day-list" label="All of today" placeholder="Add to today">
    <PageHead title="All of today" sub={sub} back="/" actions={<IconButton icon="cal" size={24}
      label="See it by the hour" to={'/calendar?view=day&date='+dateOf(facts.now,facts.zone)}/>}/>
    {listGroups(facts,projection).map(([name,rows])=><section className="ln-thing-group" key={name}>
      <h2>{name}</h2>
      {rows.map(item=><ThingRow key={item.key} facts={facts} actions={actions} item={item}/>)}
    </section>)}
    {old && <Field colour="tint" className="ln-list-old">
      <div>{old.title}</div>
      <div><Button small onClick={()=>actions.old?.('clear')}>{old.button}</Button>
        <Button small kind="outline" onClick={()=>actions.old?.('look')}>Look</Button>
        <IconButton label="Dismiss" icon="close" onClick={()=>actions.old?.('dismiss')}/></div>
    </Field>}
    {meters.length > 0 && <section className="ln-thing-group ln-list-targets"><h2>Your targets today</h2>
      {meters.map(m=><button type="button" key={m.label} onClick={()=>actions.go('/?view=aim')}>
        <span>{m.label}</span><span>{m.detail}</span>
      </button>)}</section>}
  </LinePage>;
}

let backTo:{scope:string;position:number}|undefined;
export default function DayList() {
  const navigate=useNavigate();
  const {facts,actions,blank} = useDayFacts();
  useLayoutEffect(()=>{
    if(blank||facts.loading||!backTo)return;
    const prior=backTo;backTo=undefined;
    if(prior.scope===recentSession())window.scrollTo({top:prior.position,behavior:'instant'});
  },[blank,facts.loading]);
  return blank ? null : <DayListView facts={facts} actions={{...actions,go:href=>{
    if(!href.startsWith('/?view=thing&'))return actions.go(href);
    backTo={scope:recentSession(),position:window.scrollY};
    void navigate(href,{state:{fromList:true}});
  }}}/>;
}
