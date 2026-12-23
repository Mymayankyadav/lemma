import {getDayPlanApi} from '../../../data/day-plans';
import {readDayPlan} from '../readDayPlan';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import {readDevicePref,writeDevicePref} from '../../../platform/device';
import {dateOf} from '../../../ui/line/words';
import {dayThings,type DayFacts} from './dayThings';

type AimAsk={off:boolean;asked:string};
export const askDefaults:AimAsk={off:false,asked:''};

export function aimIdeas(facts:DayFacts) {
  const open=dayThings(facts).things.filter(item=>item.state!=='done');
  const step=facts.exam&&facts.firstStep;
  const practice=open.some(item=>item.kind==='practice'||/\bproof\b/i.test(item.title));
  const cards=open.some(item=>item.kind==='cards');
  const task=open.find(item=>item.kind==='task');
  const reading=open.find(item=>/read|chapter/i.test(item.title));
  const ideas=[
    step&&'Finish '+step.charAt(0).toLowerCase()+step.slice(1),
    practice&&'One proof, slowly',
    cards&&'Catch up on cards',
    task?(/problem set/i.test(task.title)?'The problem set':task.title):'The problem set',
    reading?.title??'Read chapter 2',
    'A quiet day',
  ].filter((idea):idea is string=>!!idea&&Array.from(idea).length<=200);
  return [...new Set(ideas)].slice(0,3);
}

export function shouldAsk(facts:DayFacts,ask=readDevicePref('aimAsk',askDefaults)){
  return !facts.rest&&!facts.closed&&!facts.timer&&!facts.intention?.trim()&&!ask?.off&&
    ask?.asked!==dateOf(facts.now,facts.zone);
}

export function skipAim(day:string,stop:boolean){
  const earlier=readDevicePref<AimAsk|null>('aimAsk',null);
  writeDevicePref('aimAsk',{off:stop,asked:day});
  return ()=>{
    const current=readDevicePref('aimAsk',askDefaults);
    if(current.off===stop&&current.asked===day)writeDevicePref('aimAsk',earlier);
  };
}

export async function saveAim(text:string,input:{clock:Date|string|number;zone:string;assertCurrent?:()=>void}){
  const intention=text.trim();
  if(!intention||Array.from(intention).length>200)throw Error('Choose an aim of up to 200 letters.');
  const current=todayActionScope();
  const check=()=>{
    input.assertCurrent?.();
    if(!current())throw Error('Reopen Today.');
  };
  check();
  const api=getDayPlanApi();
  const day=dateOf(input.clock,input.zone);
  const before=await readDayPlan(day);
  check();
  if(before?.status==='closed'||before?.ritual.restDay===true||!api.setIntention)throw Error('Choose an open day.');
  const {record,actionNo}=before?await api.setIntention(before.id,before.version,intention):
    await api.createPlan({planDate:day,timeZone:input.zone,intention,ritual:{v7RitualOnly:true}});
  check();
  return {title:'For today: '+intention,undo:async()=>{
    check();
    const latest=await api.getPlan(record.id);
    check();
    if(!latest||latest.version!==record.version||latest.intention!==intention||latest.status==='closed')
      throw Error('This day changed on another device.');
    if(api.mode==='live'&&actionNo)await api.undoPlacements(actionNo);
    else if(api.mode==='demo'&&api.restoreDemoIntention)await api.restoreDemoIntention(record.id,record.version,before?.intention??null);
    else throw Error('This change has no Undo receipt.');
  }};
}
