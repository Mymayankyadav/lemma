import {useState,type ComponentType} from 'react';
import {BarSurface} from '../../../../src/features/search/line/useBar';
import {Idle} from '../../../../src/features/search/line/Idle';
import {Found} from '../../../../src/features/search/line/Found';
import {Sum} from '../../../../src/features/search/line/Sum';
import {parseSearchAnswer} from '../../../../src/features/search/answers';
import type {FoundModel,IdleFacts,Row} from '../../../../src/features/search/line/rows';
import {blank,type BarText} from '../../../../src/app/line/barText';
import {useLineFrame} from '../../../../src/app/line/frameState';
import {LINE_PLACES} from '../../../../src/app/line/places';
import {Places} from '../../../../src/ui/line';
import {DayOne} from './day';

const idle:IdleFacts = {step:{id:'step',title:'Diagonalization',detail:'Step 2 of 3',icon:'play'},
  due:14,minutes:6,unfinished:3,book:{id:'book',title:'The winding number',detail:'4 min left',icon:'book'}};
const suggestions=['chai 40 cash','25 min on compactness','how much did I study?','25 min','quiet till 6','kettle under 1500'];
const hits:Row[]=[
  {id:'step',title:'Compactness',detail:'Real Analysis, step 3 of 4',icon:'layers',step:{at:3,total:4}},
  {id:'book',title:'Principles of Analysis, chapter 2',end:'p. 36',icon:'book'},
  {id:'cards',title:'Cards that mention it',end:'9 due',icon:'cards'},
  {id:'session',title:'Session 7, compact in Hausdorff',end:'Monday',icon:'clock'},
];
const noop=()=>{};
function Sample({id}:{id:string}) {
  useLineFrame({bar:false,places:false});
  const left=id==='bar-left',sum=id==='bar-sum',empty=id==='bar-nothing',loading=id==='bar-load';
  const text=left?'move the seminar to 9, and 25 min on diagonalization now':sum?'12% of 2400':empty?'kettel':
    id==='16'||id==='bar-pulled'?'':'compact';
  const [value,update] = useState<BarText>({...blank,text,open:!left,pulled:id.endsWith('-pulled')});
  const model:FoundModel={query:text,scope:'all',hits:empty?[]:loading?hits.slice(0,1):hits,assistant:'Claude',web:true,loading};
  const write = (phrase:string)=>update(v=>({...v,text:phrase}));
  const panel = !text ? <Idle pulled={value.pulled} facts={idle} suggestions={suggestions} pick={noop} write={write} all={noop}/> :
    sum ? <Sum query={text} answer={parseSearchAnswer(text)!} write={write}/> :
    <Found model={model} pulled={value.pulled} pick={noop} filter={noop}/>;
  const host = <div className="ln-frame" data-page="today"><div className="ln-frame-foot">
    <BarSurface page="/" frame={{ownPage:true,onMark:noop,onAttach:noop}} ask={noop} say={noop} label={!text?'Carry on':'Search'}
      value={value} update={update} submit={noop} panel={panel} button={left?'Do both':sum?'Copy':empty?'Search':'Open'}/>
    {left && <Places places={LINE_PLACES} current={0}/>}
  </div></div>;
  return host;
}
function frame(id:string):ComponentType {
  return function Example() {
    return <>
      <div data-behind={id!=='bar-left' || undefined}><DayOne/></div>
      <Sample id={id}/>
    </>;
  };
}
export const screens=Object.fromEntries(['16','17','bar-pulled','found-pulled','bar-load','bar-nothing','bar-left','bar-sum'].map(id=>[id,frame(id)]));

import {Bar,Icon,LineMark,type BarAside} from '../../../../src/ui/line';
import {ReadingView,type ExtraRow} from '../../../../src/features/search/line/Reading';
import {preview,readForBar,whichOne,type PreviewInput} from '../../../../src/features/search/line/readingWords';
import {Unsure} from '../../../../src/features/search/line/Unsure';

const receipt={title:'₹40 for chai, cash',detail:'₹310 this month'};
const bad={title:'That didn’t go through',detail:'Nothing was changed. Your line is still here.'};
const keep:ExtraRow={id:'later',title:'Keep it for later',detail:'Only on this phone',icon:'pencil',pick:noop};
const searchWeb:ExtraRow={id:'search',title:'Search the web',end:'“chai 40 cash”',icon:'search',pick:noop};
const free:ExtraRow={id:'free',title:'Find 25 minutes tomorrow instead',icon:'cal',pick:noop};
const only:ExtraRow={id:'only',title:'Only open diagonalization',icon:'book',pick:noop};

// This future view has no assistant port or grant. It is only a made-up readout.
function SplitPreview() {
  return <div className="ln-read-preview">
    <button type="button" disabled className="ln-write-row">
      <span className="ln-write-sign" data-warm=""><LineMark size={26}/></span>
      <span><strong>Give the rest to Claude</strong><small>Sent: 25 min on diagonal<br/>Stays here: chai 40 cash</small></span>
    </button>
    <button type="button" disabled aria-label="Choose who plans longer lines"><Icon name="tune"/></button>
    <style>{`
      .ln-read-preview { display:flex;align-items:center;gap:14px; }
       .ln-read-preview + .ln-write-row { border-top: 1px solid var(--ln-line); }
      .ln-read-preview button + button { display:grid;place-items:center;width:48px;flex:none; }
    `}</style>
  </div>;
}

function AsideButton({paused}:{paused:boolean}) {
  return <div className="ln-read-seat" data-paused={paused||undefined}>
    <button type="button" aria-label={paused?'Claude is paused. notes.example. Open the page':'topology.example, 7 pages open. Open the page'}>
      <span>{paused?'N':'t'}</span><b>{paused?'':'7'}</b>
    </button>
    {paused && <button type="button" aria-label="Stop Claude"><i/></button>}
    <style>{`
      .ln-read-seat { display:flex; align-items:center; width:100%; height:48px; background:var(--ln-bar-disc); border-radius:24px; }
      .ln-read-seat button { display:flex; position:relative; align-items:center; justify-content:center; width:100%; min-width:48px; height:48px; padding:0; border:0; color:var(--ln-bar-words); background:transparent; }
      .ln-read-seat span { display:block; width:38px; height:38px; border-radius:50%; background:var(--ln-bar-face); color:var(--ln-bar); font:400 23px/38px var(--ln-maths); }
      .ln-read-seat b { padding-inline:8px 9px; font-size:18px; line-height:18px; font-weight:680; }
      .ln-read-seat[data-paused] { background:var(--ln-claude); }
      .ln-read-seat[data-paused] span { color:var(--ln-on-gold); background:var(--ln-field-button-light); }
      .ln-read-seat[data-paused] b { padding:0; position:absolute; left:28px; top:27px; border:2px solid var(--ln-claude-rim); width:18px; height:18px; border-radius:50%; background:var(--ln-field-button); display:grid; place-items:center; }
      .ln-read-seat[data-paused] b::after { content:''; width:2px; height:7px; border-inline:2px solid var(--ln-claude); box-sizing:content-box; }
      .ln-read-seat button + button { margin-inline-start:-5px; }
      .ln-read-seat i { display:grid; place-items:center; width:38px; height:38px; background:var(--ln-field-button); border-radius:50%; }
      .ln-read-seat i::before { content:''; width:14px; height:14px; border-radius:2px; background:var(--ln-claude); }
    `}</style>
  </div>;
}

function ReadSample({id}:{id:string}) {
  useLineFrame({bar:false,places:false});
  const timer=id==='19'||id.startsWith('today-');
  const paste=id==='bar-paste';
  const text=id==='said'?'chai forty cash, and remind me to call the library before six':timer?'25 min on diagonal':id==='20'?'chai 40 cash, 25 min on diagonal':
    id==='27'?'move it to 9':paste?'seminar to 9\nbuy graph paper friday\n25 min on compactness':
    id==='bar-bad'?'seminar moved to 8':'chai 40 cash';
  const [value,update]=useState<BarText>({...blank,text,open:true,source:id==='said'?'said':paste?'pasted':'typed'});
  const seminar={id:'a',title:paste?'Topology seminar':'The seminar',startsAt:'2026-12-23T14:30:00Z',endsAt:'2026-12-23T15:30:00Z',version:1};
  const problems={id:'b',title:'Analysis problems',startsAt:'2026-12-24T04:20:00Z',endsAt:'2026-12-24T05:20:00Z',version:1};
  const context:PreviewInput={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:value.source,
    known:{blocks:id==='27'?[seminar,problems]:[seminar],money:{enabled:true,locked:false},
      accounts:[{id:'cash',kind:'cash',label:'Cash'}],
      paths:[{id:'linear',slug:'linear',title:'Linear algebra',steps:[{title:'Diagonalization',code:'diag'}]},
        {id:'topology',slug:'topology',title:'Topology',steps:[{title:'Compactness',code:'compact'}]}]},
    progress:{'linear/diag':{at:2,total:3,detail:'construct the argument'}},
    ledger:{mode:'demo',entries:[{id:'tea',kind:'expense',status:'posted',valueOn:'2026-12-21',merchantText:'chai',amountMinor:-27000,reversesEntryId:null}]}};
  const reading=readForBar(value.text,context);
  const view=preview(reading,context);
  const extras=timer?[free,only]:id==='20'||id==='bar-bad'?[keep]:paste?[]:[keep,searchWeb];
  const fault=id==='bar-bad'?bad:undefined;
  const paused=id==='today-paused-open';
  const aside:BarAside|undefined=id.startsWith('today-')?{size:paused?'key':'count',button:<AsideButton paused={paused}/>}:undefined;
  const frame={ownPage:true,onMark:noop,onAttach:noop,aside,marks:view.marks.map(mark=>({...mark,onTap:noop}))};
  return <div className="ln-frame" data-page="today"><div className="ln-frame-foot">
    {id==='30'?<>
      <Bar ownPage onMark={noop} onAttach={noop} card={receipt} onChange={noop} onUndo={noop}/>
      <Places places={LINE_PLACES} current={0}/>
    </>:id==='27'?<Unsure model={whichOne(reading,reading.parts[0],context)} line={text}
      choose={noop} clear={noop} neither={noop} close={noop} ask={noop} edit={noop}/>:
      <BarSurface page="/" frame={frame} ask={noop} say={noop} label="Reading" value={value}
        update={update} submit={noop} button={fault?'Try again':view.button}
        panel={<ReadingView view={view} extras={extras} fault={fault} input={context} omit={noop} change={noop}
          before={id==='20'?<SplitPreview/>:undefined}/>}/>}
  </div></div>;
}
function readingFrame(id:string):ComponentType {
  return function SampleReading() {
    return <><div data-behind={id!=='30'||undefined}><DayOne/></div><ReadSample id={id}/></>;
  };
}

for (const id of ['18','19','20','said','27','30','bar-paste','bar-bad','bar-big','today-page-open','today-paused-open']) {
  screens[id]=readingFrame(id);
}

import {Answer} from '../../../../src/features/search/line/Answer';
import type {AnswerData} from '../../../../src/features/search/line/answers';
const week:AnswerData={kind:'studyTime',title:'3 h 25 min this week',today:'2026-12-23',
  description:'Counted are your timers and the time you wrote down, from Thursday to today.',
  series:[{label:'Topology',total:135,colour:'chart-sea'},{label:'Analysis',total:70,colour:'chart-neel'}],
  days:[[0,20],[45,0],[0,0],[40,5],[0,45],[35,0],[15,0]].map((parts,i)=>({
    date:'2026-12-'+(17+i),parts,total:parts[0]+parts[1],
  }))};
function answerFrame(initial:boolean):ComponentType {
  return function ExampleAnswer() {
    useLineFrame({bar:false,places:false});
    const [table,show]=useState(initial);
    return <><div data-behind=""><DayOne/></div><div className="ln-frame" data-page="today">
      <div className="ln-frame-foot">
        <Answer query="how much did I study this week" data={week} initialDay="2026-12-20" table={table}
          switchView={()=>show(!table)} keep={noop} edit={noop} clear={noop} ask={noop} openDay={noop} start={noop}/>
      </div></div></>;
  };
}
screens['22']=answerFrame(false);
screens['23']=answerFrame(true);

import {Say} from '../../../../src/features/search/line/Say';
screens['26']=function Speech() {
  useLineFrame({bar:false,places:false});
  return <><div data-behind=""><DayOne/></div>
    <div className="ln-frame" data-page="today"><div className="ln-frame-foot"><div className="ln-writing">
      <div className="ln-writing-shade" aria-hidden="true"/>
      <Say example="chai forty cash, and remind me to call the library before six" close={noop} type={noop} speak={noop}/>
    </div></div></div></>;
};

import {Files} from '../../../../src/features/search/line/Files';
import {FileReasons} from '../../../../src/features/search/line/FilesNeedYou';
import {fileChoices,type FileItem} from '../../../../src/features/search/line/fileRows';
const materials:FileItem[]=[
  {ref:'lecture',displayName:'lecture 4.pdf',source:'picker',declaredType:'application/pdf',size:100000,detail:'18 pages, looks like topology'},
  {ref:'bank',displayName:'statement-dec.pdf',source:'picker',declaredType:'application/pdf',size:100000,detail:'Savings, 1 to 18 December'},
];
screens['24']=function FileExample(){
  useLineFrame({bar:false,places:false});
  const [value,update]=useState({...blank,open:true,pulled:true});
  const choices=fileChoices(materials,{money:true,investment:true,reader:true,workflows:true,camera:true,tutor:true})
    .map(row=>row.id==='bankImport'?{...row,title:'December’s bank statement',detail:'14 lines to check'}:
      row.id==='newPath'?{...row,detail:'Covering spaces'}:row.id==='workflowInput'?{...row,detail:'Weekly problem sheet'}:row);
  return <><div data-behind=""><DayOne/></div><div className="ln-frame" data-page="today">
    <div className="ln-frame-foot"><BarSurface page="/" label="Files" value={value} update={update} ask={noop}
      frame={{onMark:noop,placeholder:'Say what to do with them',end:<button type="button" className="ln-bar-clip" aria-label="Add another"><Icon name="plus" size={24}/></button>}}
      panel={<Files items={materials} choices={choices} use={noop} remove={noop} reasons={noop}/>} submit={noop} button="Keep it"/>
    </div></div></>;
};
screens['25']=function FileProblems(){
  return <FileReasons rows={[
    {ref:'1',name:'topology-book.pdf',detail:'64 MB',kind:'pages'},
    {ref:'2',name:'lecture 5.pdf',detail:'Stopped at 40 of 62 pages',kind:'stopped',nextPage:41},
    {ref:'3',name:'notes.pdf',detail:'From another app',kind:'expired'},
    {ref:'4',name:'board.jpg',detail:'A photo',kind:'picture'},
  ]} good={2} act={noop} close={noop} leave={noop} go={noop}/>;
};

import wayCases from '../../../fixtures/line/ways.test.json';
import {findWays,type Way} from '../../../../src/app/line/ways';
import {Ways,wayChoices} from '../../../../src/features/search/line/Ways';
import {slashWords} from '../../../../src/actions/examples';
const wayScreens:Record<string,string>={
  'way-all':'/','way-tablet':'/','way-start':'','way-short':'/li','way-in':'/tutor/',
  'way-320':'/tutor/','way-none':'/kettel','way-long':'/diff','way-big':'/li',
};
const waySample:Way[]=[...wayCases.table,
  {path:'/tutor/differential-geometry-of-curves-and-surfaces/cards',name:'Cards',to:'/p/dg?tab=cards',sign:'cards'}];
const tutorSample:Way[]=waySample.filter(row=>!['/p/dg','/tutor/रैखिक-बीजगणित','/review'].includes(row.to)&&
  row.path!=='/tutor/रैखिक-बीजगणित');
tutorSample.push(
  {path:'/tutor/plans',name:'Plans',to:'/projects',sign:'list'},
  {path:'/tutor/review',name:'Review',to:'/review',sign:'redo'},
  {path:'/tutor/exam',name:'Exam',to:'/p/linear-algebra-1?tab=exam',sign:'flag'},
  {path:'/tutor/practice',name:'Practice',to:'/practice',sign:'pencil'},
  {path:'/tutor/pads',name:'Pads',to:'/pad',sign:'tablet'},
  {path:'/tutor/sessions',name:'Sessions',to:'/log',sign:'clock'});
function WaySample({id}:{id:string}){
  const wide=id==='way-tablet';
  useLineFrame({bar:false,places:false});
  const [value,update]=useState<BarText>({...blank,text:wayScreens[id],open:true});
  const table=id==='way-in'||id==='way-320'?tutorSample:id==='way-big'?
    waySample.filter(row=>row.path!=='/web/reading-list'):waySample;
  const found=findWays(table,value.text,slashWords);
  const write=(text:string)=>update(v=>({...v,text}));
  const panel=found?<Ways view={wayChoices(table,value.text,found)} write={write} pick={noop}/>:
    <Idle facts={idle} suggestions={suggestions} pulled={false} pick={noop} write={write} all={noop} go={()=>write('/')}/>;
  return <>
    <div data-behind={wide?undefined:''}><DayOne/></div>
    {wide&&<div className="ln-frame" data-page="today"><div className="ln-frame-foot">
      <Bar ownPage onMark={noop} onOpen={noop} onAttach={noop}/><Places places={LINE_PLACES} current={0}/>
    </div></div>}
    <div className="ln-frame" data-page="today"><div className="ln-frame-foot">
      <BarSurface page="/" frame={{ownPage:true,onMark:noop,onAttach:noop}} value={value} update={update}
        panel={panel} ask={noop} label="Places" submit={noop} button={found?.opens?'Open':''} say={noop}/>
    </div></div>
  </>;
}
for(const id of Object.keys(wayScreens))screens[id]=()=> <WaySample id={id}/>;
