import {weave,type Dot} from './engine';
import {initial,length,number} from './words';

/** The share sheet accepts only a seven-place drawing and three counts. */
export type WeekCounts={
  days:readonly boolean[];
  minutes:number|null;
  reviews:number|null;
  proofs:number|null;
};

export function weekLine(days:readonly boolean[]){
  const runs:Dot[][]=[];
  days.forEach((active,i)=>{
    if(!active)return;
    if(!days[i-1])runs.push([]);
    runs[runs.length-1].push([i,0]);
  });
  return runs.flatMap(run=>weave(run,{unit:49,cx:28,cy:48}).paths);
}

export function weekTitle(count:number){
  if(count===7)return 'You came back every day.';
  if(count===6)return 'You came back every day but one.';
  if(!count)return 'A quiet week. It starts again when you do.';
  return 'You came back on '+number(count,{in:'sentence'})+(count===1?' day.':' days.');
}

export function weekFigures({days,minutes,reviews,proofs}:WeekCounts){
  if(days.length!==7||!days.every(value=>typeof value==='boolean')||
    ![minutes,reviews,proofs].every(value=>value===null||Number.isSafeInteger(value)&&value>=0)){
    throw Error('Invalid weekly summary.');
  }
  const count=days.filter(Boolean).length;
  return {
    label:initial(number(count,{in:'sentence'}))+' of seven days',
    title:weekTitle(count),
    figures:[
      {figure:minutes===null?'–':length(minutes),label:'of study'},
      {figure:String(reviews??'–'),label:reviews===1?'card':'cards'},
      {figure:String(proofs??'–'),label:proofs===1?'proof, unaided':'proofs, unaided'},
    ],
  };
}
