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
