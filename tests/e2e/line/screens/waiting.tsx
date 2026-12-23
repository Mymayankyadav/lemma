import {useState} from 'react';
import type {Draft} from '../../../../src/actions/drafts';
import {blank,type BarText} from '../../../../src/app/line/barText';
import {useLineFrame} from '../../../../src/app/line/frameState';
import {Offline} from '../../../../src/features/search/line/Offline';
import {Unfinished} from '../../../../src/features/search/line/Unfinished';
import {BarSurface} from '../../../../src/features/search/line/useBar';
import type {WaitingRow} from '../../../../src/features/search/line/waiting';
import {DayOne} from './day';

const drafts:Draft[]=[
  {id:'note',text:'the comb space isn’t locally',source:'typed',at:Date.parse('2026-12-23T10:22Z'),page:'/notes',files:['picture.jpg']},
  {id:'task',text:'ask prof about the reading pro',source:'typed',at:Date.parse('2026-12-23T10:12Z'),page:'/tasks'},
  {id:'files',text:'',source:'shared',at:Date.parse('2026-12-23T09:10Z'),page:'/',files:['lecture 4.pdf','lecture 5.pdf']},
];
const waiting:WaitingRow[]=[
  {id:'draft',title:'find two short reads on coverings',detail:'For Claude, written at 9:20',sign:'lemma',remove:'Take it back'},
  {id:'receipt',title:'chai 40 cash',detail:'Already on this phone',sign:'check'},
];
const noop=()=>{};
function WaitingBar({unfinished}:{unfinished:boolean}){
  useLineFrame({bar:false,places:false});
  const [value,update]=useState<BarText>({...blank,open:true,pulled:unfinished,text:unfinished?'':'call the library'});
  const panel=unfinished?<Unfinished rows={drafts} zone="UTC" open={noop} remove={noop}/>:
    <Offline rows={[]} extra={waiting} connected={false} assistant="Claude" open={noop} remove={noop}/>;
  return <div className="ln-frame" data-page="today"><div className="ln-frame-foot">
    <BarSurface value={value} page="/" label={unfinished?'Not finished yet':'Waiting to go out'}
      frame={{ownPage:true,onMark:noop,onAttach:noop,placeholder:unfinished?'Or start a new line':undefined}}
      ask={noop} say={noop} update={update} submit={noop} button="Add it" panel={panel}/>
  </div></div>;
}
function Sample({unfinished}:{unfinished:boolean}){
  return <><div data-behind><DayOne/></div><WaitingBar unfinished={unfinished}/></>;
}
export const screens={
  '28':()=> <Sample unfinished/>,
  '29':()=> <Sample unfinished={false}/>,
};
