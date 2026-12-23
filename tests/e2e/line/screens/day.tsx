import {WeekView} from '../../../../src/features/home/line/WeekPage';
import {QuietView} from '../../../../src/features/home/line/Quiet';
import {Closed,Closing} from '../../../../src/features/home/line/Closed';
import {CloseView} from '../../../../src/features/home/line/CloseView';
import {closingRows} from '../../../../src/features/home/line/closeLines';
import {looseEnds} from '../../../../src/features/ritual/v7/closeModel';
import {MorningView} from '../../../../src/features/home/line/MorningView';
import {morningDefault} from '../../../../src/features/home/line/morningLines';
import {AimView} from '../../../../src/features/home/line/AimView';
import {FirstDay} from '../../../../src/features/home/line/FirstDay';
import {ThingView} from '../../../../src/features/home/line/Thing';
import type {TaskRecord} from '../../../../src/data/tasks/contract';
import {useNavigate} from 'react-router';
import {useEffect, useState, type ComponentType} from 'react';
import {DayListView} from '../../../../src/features/home/line/DayList';
import {dayThings} from '../../../../src/features/home/line/dayThings';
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

const targets=[
  {key:'focus',label:'Focus',value:35,max:120},
  {key:'reviews',label:'Reviews',value:12,max:20},
  {key:'practice',label:'Practice',value:0,max:1},
];
function ListExample({ticked=false}:{ticked?:boolean}){
  const go=useNavigate();
  const [facts,set]=useState<DayFacts>({...basic,targets:ticked?[]:targets,old:ticked?0:6,
    items:dayItems.map(item=>['step3','review'].includes(item.key)?{...item,subject:'Analysis'}:item)});
  const tick=(item:Parameters<DayActions['tick']>[0])=>{
    const day=dayThings(facts),index=day.things.findIndex(t=>t.key===item.key);
    const finished=item.state!=='done';
    set({...facts,items:complete(item.key,facts.items),held:{item,index}});
    return done({title:item.title+(finished?', done':', open again'),detail:(day.done+(finished?1:-1))+' of '+day.total+' today',
      onUndo:()=>set(facts),onGone:()=>set(prior=>({...prior,held:undefined}))});
  };
  useEffect(()=>{
    if(ticked)return tick(dayThings(facts).things.find(t=>t.key==='notebooks')!);
  },[ticked]);
  return <DayListView facts={facts} actions={{go,start:item=>go(item.open),retry:()=>set(basic),keep:()=>{},tick}}/>;
}

const friday='2026-12-25';
const busyItems:DayItem[]=[
  {kind:'task',key:'set',title:'Problem set 6, the last two',subject:'Analysis',due:friday,at:at('23:59',friday),second:'midnight'},
  {kind:'task',key:'goal',title:'Diagonalization, once more',subject:'Linear Algebra',due:friday,second:'exam tomorrow'},
  ...Array.from({length:12},(_,i):DayItem=>({kind:'task',key:'task'+i,title:'Read '+i,due:friday,minutes:25})),
  {kind:'block',key:'busy',title:'Meeting',at:at('13:00',friday),until:at('13:30',friday)},
  ...Array.from({length:2},(_,i):DayItem=>({kind:'task',key:'done'+i,title:'Finished '+i,doneAt:at('08:30',friday)})),
];
const crowded=fixture({items:busyItems,now:Date.parse(at('10:30',friday)),
  exam:{subject:'Algebra',date:'2026-12-26'},examStep:'goal',bedtime:'11',capacity:200});
const rest=fixture({items:[dayItems[3]],now:Date.parse(at('09:20','2026-12-27')),rest:true});
const emptyDay=fixture({items:[],exam:{subject:'Analysis',date:'2026-12-26'},firstStep:'Diagonalization'});

function OneThing(){
  const go=useNavigate();
  const [task,set]=useState<TaskRecord>({id:'set',version:1,title:'Problem set 6',estimateMinutes:80,position:0,
    body:'',createdAt:morning,updatedAt:morning,priority:'normal',due:{kind:'date',date:friday},
    status:'backlog',completedAt:null,link:'https://coursework.example/',
    parts:Array.from({length:5},(_,i)=>({id:String(i),title:'Problem '+(i+1),done:i<3}))});
  return <ThingView facts={{task,zone,now:Date.parse(morning),
    item:{kind:'task',key:'set',id:'set',title:task.title,due:friday,subject:'Real Analysis',minutes:80},
    origin:{text:'A mail on Monday, 4:10',href:'/life/mail?message=one'},
    file:{id:'sheet',title:'The sheet',pages:2}}}
    actions={{go,part:id=>set({...task,parts:task.parts?.map(p=>p.id===id?{...p,done:!p.done}:p)}),
      act:command=>{if(command==='back')void go('/?view=list');}}}/>;
}

function BriefExample(){
  const go=useNavigate();
  const [pref,set]=useState(morningDefault);
  return <MorningView pref={pref} brief={{date:'Wednesday, 7:30',title:'Good morning. Three days to the exam.',lines:[
    {tone:'brick',icon:'play',title:'Start with diagonalization',note:'25 min before the meeting at 3',href:'/study'},
    {tone:'neel',icon:'cards',title:'14 cards are due',note:'Six minutes, mostly compactness',href:'/review'},
    {tone:'marigold-field',icon:'bag',title:'Electricity by Monday',note:'₹1,240, and you stay ₹13,410 free',href:'/money/bills'},
    {tone:'band',icon:'moon',title:'You slept 6 h 25',note:'Half an hour under your usual',href:'/life'},
    {tone:'ground',icon:'file',title:'Notebooks arrived',note:'At the mailroom until 6',href:'/life/activity'},
  ]}} actions={{go,close:()=>go('/'),read:()=>{},adjust:()=>go('/settings'),switchOn:on=>set({...pref,on})}}/>;
}
function AimExample(){
  const go=useNavigate();
  return <AimView total={13} ideas={['Finish diagonalization','One proof, slowly','Catch up on cards']}
    save={()=>go('/')} skip={()=>go('/')}/>;
}
function FirstExample(){
  const go=useNavigate();
  return <FirstDay money facts={{...basic,items:[]}} actions={{go,keep:()=>{},retry:()=>{},tick:()=>{},start:()=>{}}}/>;
}

function EndExample(){
  const go=useNavigate();
  const [rows,set]=useState(()=>closingRows(looseEnds({date:today,zone,tasks:[],blocks:[],thoughts:[
    'Look at the lemma’s assumption again','Buy milk',
  ].map((text,i)=>({id:String(i),text,studyEntryId:i?null:'focus',status:'open' as const,version:1,
    createdAt:at('14:00'),updatedAt:at('14:00'),destinationKind:null,destinationId:null,resolvedAt:null}))}),[],
    [{id:'buy',title:'Milk',supplyId:null,status:'needed',quantity:'1',neededOn:'2026-12-25',version:1}],zone));
  return <CloseView facts={{rows,date:today,zone,aim:'Why the finite subcover matters',
    tomorrow:{title:'Analysis problems',minutes:50,startsAt:at('09:00','2026-12-24')}}} actions={{back:()=>go('/'),
    choose:(row,choice)=>set(before=>before.map(value=>value.key===row.key?{...row,choice}:value)),
    edit:()=>{},change:()=>{},finish:()=>go('/')}}/>;
}
function ClosedExample(){
  const go=useNavigate();
  return <Closed date={today} results={{total:13,minutes:95,reviews:37,proofs:1}}
    tomorrow="Tomorrow opens with analysis problems at 9." leave={()=>go('/')} share={()=>{}}/>;
}

export const DayOne = fixture({cards:dayStates.cards});
export const screens = {
  '1': DayOne,
  '9': {view:EndExample,path:'/today/close',now:at('21:00')},
  '4': {view:ClosedExample,path:'/today/close',now:at('21:00')},
  'today-closing': {view:()=> <Closing total={13}/>,path:'/today/close',now:at('21:00')},
  '10': {view:()=> <WeekView facts={{
    dates:[17,18,19,20,21,22,23].map(n=>'2026-12-'+n),days:[true,true,false,true,true,true,true],
    minutes:205,reviews:84,proofs:1,
    lines:'Compact sets are closed, in your own words. Open sets came loose again, so they open tomorrow.',
    exam:'Next week the exam is on Saturday. Five hours are held for it.',
  }} back={()=>{}} share={()=>{}}/>,path:'/week'},
  '11': {view:()=> <QuietView choice={0} restart={0} choose={()=>{}} close={()=>{}} over={false} progress={.452}/>,path:'/mindful'},
  '7': {view:BriefExample,path:'/?view=morning',now:at('07:30')},
  '8': {view:AimExample,path:'/?view=aim',now:at('07:30')},
  '12': {view:FirstExample,path:'/',now:morning},
  '6': {view:OneThing,path:'/?view=thing&kind=task&id=set',now:morning},
  '5': {view:ListExample,path:'/?view=list',now:morning},
  'list-tick': {view:()=> <ListExample ticked/>,path:'/?view=list',now:morning},
  'list-big': {view:ListExample,path:'/?view=list',now:morning},
  '13': {view:crowded,now:at('10:30',friday)},
  '14': {view:rest,now:at('09:20','2026-12-27')},
  'today-empty': {view:emptyDay,now:morning},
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
