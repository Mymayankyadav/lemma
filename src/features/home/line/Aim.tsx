import {useRef,useState} from 'react';
import {useNavigate} from 'react-router';
import {done} from '../../../app/line/doneCard';
import {dateOf} from '../../../ui/line/words';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import {AimView} from './AimView';
import {aimIdeas,saveAim,skipAim} from './aims';
import {dayThings} from './dayThings';
import {useDayFacts} from './useDayFacts';

export default function Aim(){
  const {facts,actions,blank}=useDayFacts();
  const go=useNavigate();
  const [waiting,wait]=useState(false);
  const lock=useRef(false);
  const close=()=>go('/',{replace:true,state:{lineBack:true}});
  function skip(stop:boolean){
    const undo=skipAim(dateOf(facts.now,facts.zone),stop);
    close();
    if(stop)done({title:'It won’t ask again',onUndo:undo});
  }
  async function save(text:string){
    if(lock.current)return;
    lock.current=true;wait(true);
    const current=todayActionScope();
    const fail=()=>{if(current())done({title:'This day changed. Open it again.',fault:true});};
    try{
      const saved=await saveAim(text,{clock:facts.now,zone:facts.zone});
      if(!current())return;
      actions.retry();close();
      done({title:saved.title,onUndo:()=>{if(current())void saved.undo().then(actions.retry,fail);}});
    }catch{fail();}
    finally{lock.current=false;wait(false);}
  }
  if(blank)return null;
  return <AimView total={dayThings(facts).total} ideas={aimIdeas(facts)}
    save={text=>void save(text)} skip={skip} waiting={waiting}/>;
}
