import {onAccountChange} from '../authBoundary';
import type {Intake} from './intake';

export type FileReview = {target:'newPath'|'workflowInput'; files:readonly File[]; current:()=>boolean};
let pending:FileReview|undefined;
let release:(()=>void)|undefined;
const listeners=new Set<()=>void>();
export const subscribeReview=(notify:()=>void)=>{
  listeners.add(notify);
  return ()=>{listeners.delete(notify);};
};
export function clearReview(selection:FileReview|undefined) {
  if (!selection || pending!==selection) return;
  release?.();
  release=undefined;
  pending=undefined;
  listeners.forEach(notify=>notify());
}
export function stageReview(target:FileReview['target'],draft:Intake,revision:number,files:File[]) {
  const current=()=>draft.current() && draft.get().revision===revision;
  if (!files.length || !current()) throw Error('Pick again');
  clearReview(pending);
  const row={target,files,current};
  pending=row;
  release=draft.subscribe(()=>{if(!current()) clearReview(row);});
  listeners.forEach(notify=>notify());
}
export const fileReview=(target:FileReview['target'])=>pending?.target===target && pending.current()?pending:undefined;
export const workflowReview=()=>fileReview('workflowInput');
onAccountChange(()=>clearReview(pending));
