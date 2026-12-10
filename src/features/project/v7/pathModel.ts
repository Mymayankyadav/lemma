import type {CheckpointUi,CheckpointView} from '../../../data/types';

/** PLAN §6.9. Pure rules for the Path constellation map, so the five node states are testable from data. */
export type NodeState='demonstrated'|'current'|'proposed'|'up_next'|'locked';
/** A checkpoint to revisit was demonstrated and is due a recheck; the project's own done count includes it. */
export const isDemonstrated=(ui:CheckpointUi)=>ui==='done'||ui==='revisit';
export const nodeStateOf=(ui:CheckpointUi):NodeState=>
 isDemonstrated(ui)?'demonstrated':ui==='now'?'current':ui==='proposed'?'proposed':ui==='locked'?'locked':'up_next';
/** Node diameters in px: star-dot 20, current ring 28, proposed 20, up next 16, locked 8. */
export const nodeSize:Readonly<Record<NodeState,number>>={demonstrated:20,current:28,proposed:20,up_next:16,locked:8};
export const nodeWord:Readonly<Record<NodeState,string>>={demonstrated:'Demonstrated',current:'In progress',proposed:'Proposed',up_next:'Up next',locked:'Locked'};
const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'] as const;
/** "2 Nov" from an ISO date or instant (day first, whatever the browser locale); empty when missing or invalid. */
export function shortDate(iso:string|null|undefined):string{
 if(!iso)return '';
 const plain=/^\d{4}-\d{2}-\d{2}$/.test(iso),at=new Date(plain?iso+'T12:00:00Z':iso);
 if(!Number.isFinite(at.getTime()))return '';
 return plain?at.getUTCDate()+' '+months[at.getUTCMonth()]:at.getDate()+' '+months[at.getMonth()];
}
/** Name unfinished prerequisites in path display order, including later checkpoints. */
export function waitingFor(checkpoints:readonly CheckpointView[],index:number):string|null{
 const required=checkpoints[index]?.prereqs;
 if(!required?.length)return null;
 const pending=checkpoints.filter(parent=>required.includes(parent.code)&&!isDemonstrated(parent.ui));
 return pending.map(parent=>parent.title).join(', ')||null;
}
export interface NodeText{state:NodeState;label:string;detail:string}
/** The text beside each node. The label always carries the state in words, never the mark alone. */
export function currentStudyStep(checkpoint:Pick<CheckpointView,'currentStep'|'stepsTotal'>){
 const total=Math.max(0,checkpoint.stepsTotal),index=Math.min(Math.max(0,checkpoint.currentStep),total);
 return {index,ordinal:index<total?index+1:null,total};
}
export function nodeText(checkpoints:readonly CheckpointView[],index:number,step?:string|null):NodeText{
 const cp=checkpoints[index],state=nodeStateOf(cp.ui);
 if(state==='demonstrated'){
  const date=shortDate(cp.demonstratedAt),due=shortDate(cp.recheckDue);
  const parts=['Demonstrated'+(date?' '+date:'')];
  if(cp.ui==='revisit')parts.push('recheck due'+(due?' '+due:''));
  return {state,label:'Demonstrated',detail:parts.join(' · ')};
 }
 if(state==='current'){
  const {total,ordinal:at}=currentStudyStep(cp);
  return {state,label:'In progress',detail:total&&at===null?'All steps completed':total?'Step '+at+' of '+total+(step?': '+step:''):'Step details are not written yet'};
 }
 if(state==='proposed')return {state,label:'Proposed',detail:'Proposed by your tutor'};
 if(state==='locked'){const need=waitingFor(checkpoints,index);return {state,label:'Locked',detail:need?'After '+need:'Locked'};}
 return {state,label:'Up next',detail:'Up next'};
}
/** Index of the node where the solid line ends: the current checkpoint, else the first not yet demonstrated, else the last. */
export function lineEnd(checkpoints:readonly CheckpointView[]):number{
 const now=checkpoints.findIndex(cp=>cp.ui==='now');
 if(now>=0)return now;
 const open=checkpoints.findIndex(cp=>!isDemonstrated(cp.ui));
 return open>=0?open:Math.max(0,checkpoints.length-1);
}
export const stageCount=(stage:readonly CheckpointView[])=>({done:stage.filter(cp=>isDemonstrated(cp.ui)).length,total:stage.length});
export const stageLabel=(name:string,stage:readonly CheckpointView[])=>{const {done,total}=stageCount(stage);return name.toUpperCase()+' · '+done+' of '+total;};
export const dueTotal=(checkpoints:readonly CheckpointView[])=>checkpoints.reduce((sum,cp)=>sum+Math.max(0,cp.dueCards),0);
