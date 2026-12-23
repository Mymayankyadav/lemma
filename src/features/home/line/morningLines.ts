import {readDevicePref,writeDevicePref} from '../../../platform/device';
import type {LineIconName} from '../../../ui/line/Icon';
import {clock,dateOf,initial,length,number} from '../../../ui/line/words';
import {recentSession,recentStorageKey} from '../../../ui/v7/recentScope';
import {moneyText} from '../../money/format';
import {localMinute} from '../v7/todayModel';
import {parcelTile,supplyTile,weekday} from './dayRows';
import {dayThings,daysApart,type DayFacts} from './dayThings';

export type MorningPref={on:boolean;at:string;short:boolean;ring:boolean};
export const morningDefault:MorningPref={on:true,at:'07:30',short:false,ring:false};
export const validMorningTime=(at:string)=>/^(?:0\d|1[01]):[0-5]\d$/.test(at);
export function morningPref(){
  const saved=readDevicePref('morningLines',morningDefault);
  return saved&&validMorningTime(saved.at)?{...morningDefault,...saved}:morningDefault;
}

export function setBriefLength(short:boolean) {
  const saved=readDevicePref<MorningPref|null>('morningLines',null);
  const prior=morningPref();
  writeDevicePref('morningLines',{...prior,short});
  return {title:short?'Three lines from tomorrow on':'Five lines from tomorrow on',undo:async()=>{
    const current=morningPref();
    if(current.short!==short)throw Error('The morning changed.');
    const unchanged=current.at===prior.at&&current.on===prior.on&&current.ring===prior.ring;
    writeDevicePref('morningLines',unchanged?saved:{...current,short:prior.short});
  }};
}

export type MorningLine={
  tone:'brick'|'neel'|'marigold-field'|'band'|'ground';
  icon:LineIconName;title:string;note?:string;href:string;
};
export type Morning={date:string;title:string;lines:MorningLine[]};
export type MorningFacts={
  due?:number;sleep?:number|null;usual?:number|null;moneyOn?:boolean;safe?:number;billMinor?:number|null;
  short?:boolean;firstHref?:string;
};

const word=(n:number)=>number(n,{in:'sentence'});
const lower=(s:string)=>s.slice(0,1).toLowerCase()+s.slice(1);

export function usualWords(minutes:number,usual?:number|null){
  if(usual==null)return 'Last night';
  const difference=minutes-usual;
  if(Math.abs(difference)<15)return 'About your usual';
  const rounded=Math.round(Math.abs(difference)/15)*15;
  const amount=rounded===90?'An hour and a half':initial(length(rounded,{in:'sentence'}));
  return amount+(difference<0?' under':' over')+' your usual';
}

export function morningLines(facts:DayFacts,extra:MorningFacts={}):Morning{
  const {zone,now,exam}=facts;
  const today=dateOf(now,zone);
  const distance=exam?daysApart(today,exam.date):Infinity;
  const when=(at:string)=>clock(at,{...facts,in:'sentence'});
  const open=dayThings(facts).things.filter(item=>item.state!=='done');
  const next=open.filter(item=>item.kind==='block'&&item.at&&Date.parse(item.at)>now)
    .sort((a,b)=>a.at!.localeCompare(b.at!))[0];
  const header=distance>=0&&distance<=14?distance===0?'The exam is today.':
    distance===1?'The exam is tomorrow.':initial(word(distance))+' days to the exam.':
    next?next.title+' is at '+when(next.at!)+'.':undefined;
  const lines:MorningLine[]=[];
  const start=open.find(item=>item.kind==='task'||item.kind==='checkpoint'||item.kind==='practice'||item.study);
  const step=facts.firstStep||start?.title;
  if(step){
    const duration=length(start?.minutes??25);
    lines.push({tone:'brick',icon:'play',title:'Start with '+lower(step),
      note:next&&next!==start?duration+' before the '+lower(next.title)+' at '+when(next.at!):'about '+duration,
      href:extra.firstHref??start?.open??'/study'});
  }
  const cards=open.find(item=>item.kind==='cards');
  const count=extra.due??0;
  if(count>0){
    const minutes=cards?.minutes;
    const duration=minutes?initial(word(minutes))+(minutes===1?' minute':' minutes'):undefined;
    lines.push({tone:'neel',icon:'cards',title:count+(count===1?' card is due':' cards are due'),
      note:[duration,cards?.topic&&'mostly '+cards.topic].filter(Boolean).join(', '),href:cards?.open??'/review?start=1'});
  }
  const bill=open.filter(item=>item.kind==='bill'&&item.due).sort((a,b)=>a.due!.localeCompare(b.due!))[0];
  if(extra.moneyOn&&!facts.moneyLocked&&bill){
    const minor=extra.billMinor;
    const free=extra.safe!=null&&minor!=null?extra.safe-Math.abs(minor):null;
    const note=facts.hidden||facts.blurAmounts?'Amounts are hidden':minor==null?undefined:
      moneyText(Math.abs(minor))+(free!=null&&free>=0?', and you stay '+moneyText(free)+' free':'');
    lines.push({tone:'marigold-field',icon:'bag',title:bill.title+' by '+weekday(bill.due!),note,href:bill.open});
  }
  if(extra.sleep!=null)lines.push({tone:'band',icon:'moon',title:'You slept '+length(extra.sleep),
    note:usualWords(extra.sleep,extra.usual),href:'/life'});
  const parcel=open.find(item=>item.kind==='parcel');
  const supply=open.find(item=>item.kind==='supply');
  const mail=open.find(item=>item.kind==='mail'&&item.due);
  const last=parcel&&parcelTile(parcel,facts)||supply&&supplyTile(supply);
  if(last)lines.push({tone:'ground',icon:'file',title:last.title,note:last.second,href:last.thing.open});
  else if(mail)lines.push({tone:'ground',icon:'mail',title:mail.title,note:'By '+weekday(mail.due!),href:mail.open});
  return {date:weekday(today)+', '+clock(now,facts),title:'Good morning.'+(header?' '+header:''),
    lines:extra.short?lines.slice(0,3):lines};
}

export function morningDue(facts:DayFacts,pref:MorningPref,seen:string|null,occupied=false){
  const minute=localMinute(new Date(facts.now),facts.zone);
  const [hour,start]=pref.at.split(':').map(Number);
  return pref.on&&validMorningTime(pref.at)&&minute>=hour*60+start&&minute<720&&!facts.timer&&
    !occupied&&!facts.rest&&!facts.closed&&seen!==dateOf(facts.now,facts.zone);
}

const seenKey=()=>recentStorageKey('lemma.morning.seen',recentSession());
export function lastMorning(){
  try{const key=seenKey();return key&&localStorage.getItem(key);}catch{return null;}
}
export function markMorning(day:string){
  try{const key=seenKey();if(key)localStorage.setItem(key,day);}catch{/* Device storage is optional. */}
}
