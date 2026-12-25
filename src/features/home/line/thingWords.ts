import {clock,dateOf,initial,length,number} from '../../../ui/line/words';
import {weekday} from './dayRows';
import type {ThingFacts} from './thingFacts';

export type Edit='date'|'subject'|'length'|'details'|'mail'|'list';
export type Word=string | {text:string;edit:Edit};
const field=(edit:Edit,text:string)=>({edit,text});
const cardinal=(n:number)=>number(n,{in:'sentence',through:20});
export function partCount(done:number,total:number){
  return initial(cardinal(done))+' of '+cardinal(total);
}

export function thingWords({item,task,zone,now}:ThingFacts):Word[][]{
  const due=item.due&&weekday(item.due);
  const time=(at:string)=>clock(at,{zone,in:'sentence'});
  const sentences:Word[][]=[];
  switch(item.kind){
    case 'task': {
      const date=due?due+', '+(item.at?time(item.at):'midnight'):null;
      const line:Word[]=date?['Due ',field('date',date)]:[field('date','No date yet')];
      if(item.subject)line.push(date?' for ':', for ',field('subject',item.subject));
      line.push('.');
      const left=task?.parts?.filter(p=>!p.done).length??0;
      const needs=left===1?'The last part needs':left?'The last '+cardinal(left)+' need':'It needs';
      if(task?.parts?.length&&!left){sentences.push(line);break;}
      sentences.push(line,item.minutes?[needs+' about ',field('length',length(item.minutes)),'.']:
        ['How long it takes ',field('length','isn’t known'),'.']);
      break;
    }
    case 'bill':
      if(due)sentences.push(['Due ',field('details',due),', for ',field('details',item.title),'.']);
      if(item.amount)sentences.push(['It is '+item.amount+'.']);
      break;
    case 'parcel':
      if(item.place)sentences.push(['At the ',field('details',item.place),item.until?' until '+time(item.until)+'.':'.']);
      else if(item.until)sentences.push(['Until '+time(item.until)+'.']);
      if(item.at)sentences.push(['It came at '+time(item.at)+'.']);
      break;
    case 'supply':
      if(item.left!=null)sentences.push([initial(cardinal(Math.max(0,item.left)))+(item.left===1?' day':' days')+' left.']);
      if(item.list)sentences.push(['It’s on ',field('list',item.list+'’s list'),'.']);
      break;
    case 'thought':
      if(item.at)sentences.push(['Written ',field('details',(dateOf(item.at,zone)===dateOf(now,zone)?'today':weekday(dateOf(item.at,zone)))+
        ' at '+time(item.at)),item.second?.toLowerCase().includes('focus')?', during focus.':'.']);
      break;
    case 'mail':
      if(due)sentences.push(['An answer until ',field('mail',due),'.']);
  }
  return sentences;
}

export function roomWords({item,room}:ThingFacts){
  const span=item.minutes&&length(item.minutes);
  const until=item.due?' before '+weekday(item.due):'';
  const canSplit=room?.kind==='split';
  return {
    label:span?'Find '+span+' for it':'Find time for it',
    edge:canSplit||room?.kind==='none',
    text:canSplit?'No free '+span+until+'. Two times '+length(item.minutes!/2)+' would fit.':
      room?.kind==='none'?'No room'+until+'.':undefined,
  };
}

export function courseLink(raw?:string|null){
  if(!raw)return;
  try{
    const url=new URL(raw);
    if((url.protocol==='https:'||url.protocol==='http:')&&!url.username&&!url.password)return {href:url.href,label:url.hostname};
  } catch { /* Unusable links do not become actions. */ }
}
