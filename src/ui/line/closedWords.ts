import {initial,length,number} from './words';

export type Results={minutes:number;reviews:number;proofs:number;total:number};
export function closedWords({minutes,reviews,proofs,total}:Results) {
  const cardinal=(n:number)=>number(n,{in:'sentence',through:20});
  const parts=[
    minutes>0?length(minutes)+' of focus':'',
    reviews>0?reviews+(reviews===1?' review':' reviews'):'',
    proofs>0?cardinal(proofs)+(proofs===1?' proof':' proofs')+' you wrote without help':'',
  ].filter(Boolean);
  if(!parts.length)return {first:'A quiet day.',second:'It is closed all the same.'};
  const last=parts.pop()!;
  const first=initial((parts.length?parts.join(', ')+' and ':'')+last)+'.';
  const second=initial(cardinal(total))+(total===1?' thing':' things')+', one line.';
  return {first,second};
}
