import {useNavigate} from 'react-router';
import {useEffect, useState, type ComponentType} from 'react';
import {TodayView} from '../../../../src/features/home/line/Today';
import type {DayFacts, DayItem} from '../../../../src/features/home/line/dayThings';
import {at, dayItems, dayStates, morning, today, weekMinutes, zone, nextDay, openThoughts} from '../../../fixtures/line/day';
import type {DayActions} from '../../../../src/features/home/line/actions';
import {useLineFrame} from '../../../../src/app/line/frameState';
import {LINE_PLACES} from '../../../../src/app/line/places';
import {Bar, Places} from '../../../../src/ui/line';
import {seatSpace} from '../../../../src/app/line/seat';
import {moveBar} from '../../../../src/ui/line/motion';
import {useMinWidth} from '../../../../src/app/v7/useMinWidth';
import {done} from '../../../../src/app/line/doneCard';

const basic: DayFacts = {
  ...dayStates.morning, now:Date.parse(morning), zone, week:weekMinutes,
  subjects:[{name:'Topology',minutes:135},{name:'Analysis',minutes:70}],
};
const complete = (key: string, items: readonly DayItem[]) =>
  items.map(item => item.key === key ? {...item,doneAt:item.doneAt ? undefined : morning} : item);
const afternoon = dayItems.map(item => ['step2','step3','meeting','electricity','project'].includes(item.key) ?
  {...item, doneAt:at('16:58')} : item);
const long = dayItems.map(item => {
  if (item.key === 'step2') return {...item, title:'The tubular neighbourhood theorem, second proof'};
  if (item.key === 'meeting') return {...item, title:'Reading the grant application with the whole review committee'};
  if (item.key === 'seminar') return {...item, title:'Topology seminar: covering spaces and what they are good for'};
  if (item.kind === 'parcel' || item.kind === 'supply') return {...item, kind:'task' as const, due:today};
  return item;
});

function fixture(changes: Partial<DayFacts>): ComponentType {
  return function Example() {
    const go = useNavigate();
    const [facts, set] = useState<DayFacts>({...basic, ...changes});
    const actions: DayActions = {
      go, start: item => go(item.open), retry: () => set(basic),
      keep: () => {
        set({...facts, cards:undefined});
        done({title:'5 cards kept',detail:'The first one comes tomorrow',onUndo:()=>set(facts)});
      },
      tick: item => {
        if (!item.tick) return void go(item.open);
        set({...facts,items:complete(item.key,facts.items)});
        done({title:item.title + ', done',onUndo:()=>set(facts)});
      },
    };
    return <TodayView facts={facts} actions={actions}/>;
  };
}

const byNight = dayItems.slice(0,11).map(item => ({...item,doneAt:at('20:10')}));
const night: DayFacts = {...basic,items:[...byNight,...openThoughts],openThoughts,now:Date.parse(at('21:10')),tomorrow:nextDay};
const missedItems: DayItem[] = [...nextDay, ...Array.from({length:7},(_,i):DayItem =>
  ({...dayItems[7],key:'task-' + i,due:'2026-12-24'}))];
const missed = fixture({items:missedItems, now:Date.parse(at('08:31','2026-12-24')),current:'analysis',
  yesterdayOpen:true, missed:[dayItems[2],openThoughts[0]]});
const closed = fixture({...night,closed:true,openThoughts:[],items:dayItems.map(item=>({...item,doneAt:at('20:10')}))});

// Chromium has no Android web overlay. Its fixture uses the same measured native seat as Core 3.
function WithPage({paused=false}:{paused?:boolean}) {
  const tablet = useMinWidth(900);
  const [shown,setShown] = useState(true);
  useEffect(() => {
    const bar=document.querySelector<HTMLElement>('.ln-frame [data-part="bar"]');
    if (!bar || tablet || !shown) return;
    const space = seatSpace({side:'right',size:paused ? 'key' : 'count',pages:7,putAway:false});
    moveBar(bar,'right',space);
    return () => moveBar(bar,'right',0);
  },[tablet,shown,paused]);
  return <>
    <DayOne/>
    {!tablet && shown && <div className="ln-fixture-seat" data-paused={paused || undefined}>
      <button type="button" aria-label={paused ? 'Claude is paused. notes.example. Open the page' :
        'topology.example, 7 pages open. Open the page'} onClick={()=>setShown(false)}>
        <span>{paused ? 'N' : 't'}</span><b>{paused ? '' : '7'}</b>
      </button>
      {paused && <button type="button" aria-label="Stop Claude" onClick={()=>setShown(false)}><i/></button>}
      <style>{`
      .ln-fixture-seat { position:fixed; right:14px; bottom:54px; z-index:10000; display:flex; align-items:center;
        width:60px; height:60px; border-radius:30px; background:var(--ln-bar); }
      .ln-fixture-seat button { position:relative; display:flex; background:transparent; align-items:center; justify-content:center;
        width:60px; height:60px; border:0; padding:0; cursor:pointer; }
      .ln-fixture-seat span { display:block; font:400 27px/44px var(--ln-maths); color:var(--ln-bar); background:var(--ln-tint);
        width:44px; height:44px; border-radius:50%; }
      .ln-fixture-seat b { position:absolute; left:39.5px; top:-8.5px; font:680 16px/16px var(--ln-app); width:27px;
        height:27px; border-radius:8px; box-sizing:border-box; background:var(--ln-ground); border:2.5px solid var(--ln-outline); color:var(--ln-words); display:grid; place-items:center; }
      .ln-fixture-seat[data-paused] { width:110px; background:var(--ln-claude); }
      .ln-fixture-seat[data-paused] span { background:var(--ln-field-button-light); color:var(--ln-on-gold); }
      .ln-fixture-seat[data-paused] b { left:40px; top:-8px; height:26px; width:26px; border:2.5px solid var(--ln-claude-rim); border-radius:50%; background:var(--ln-field-button); }
      .ln-fixture-seat[data-paused] b:before { content:''; position:absolute; top:6px; left:8px; border-inline:2px solid var(--ln-claude);
        width:2px; box-sizing:content-box; height:10px; }
      .ln-fixture-seat button + button { width:48px; height:48px; margin-inline:-4px 0; }
      .ln-fixture-seat i { display:grid; place-items:center; width:44px; height:44px; background:var(--ln-field-button); border-radius:50%; }
      .ln-fixture-seat i:before { content:''; width:14px; height:14px; background:var(--ln-claude); border-radius:2px; }
      `}</style>
    </div>}
  </>;
}

const Reading = fixture({reading:dayStates.reading});
function VerifiedBar() {
  useLineFrame({bar:false,places:false});
  const noop = () => {};
  return <div className="ln-frame" data-page="today"><div className="ln-frame-foot">
    <Bar ownPage connected="claude" onMark={noop} onAttach={noop} onOpen={noop}/>
    <Places places={LINE_PLACES} current={0}/>
  </div></div>;
}

export const DayOne = fixture({cards:dayStates.cards});
export const screens = {
  '1': DayOne,
  '2': fixture({items:afternoon, now:Date.parse(at('16:59')), current:'review',due:dayStates.afternoon.due}),
  '15': fixture({cards:dayStates.cards}),
  'today-tick': fixture({items:complete('step2',dayItems), current:'review', justDone:{title:'Step 2',at:Date.parse(morning)}}),
  'today-load': fixture({loading:true}),
  'today-wait': fixture({waiting:'calendar'}),
  'today-offline': fixture({offline:dayStates.offline}),
  'today-error': fixture({failed:'calendar'}),
  '3': {view:fixture(night),now:dayStates.evening.now},
  'today-timer': fixture({timer:{key:'step2',end:dayStates.timer.endsAt,seconds:1002,minutes:25}}),
  'today-needs': fixture({question:dayStates.question}),
  'today-claude': () => <><Reading/><VerifiedBar/></>,
  'today-closed': {view:closed,now:dayStates.evening.now},
  'today-missed': {view:missed,now:at('08:31','2026-12-24')},
  'today-two': fixture({conflict:{...dayStates.conflict,field:'clock',retry:async()=>{}}}),
  'today-page': WithPage,
  'today-paused': () => <WithPage paused/>,
  'today-long': fixture({items:long,exam:{subject:'Differential Geometry and Lie Groups',date:'2026-12-26'}}),
};
