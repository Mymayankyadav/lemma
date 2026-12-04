import type {DeckNode,ReviewItem} from '../../../data/types';
/** The durable command reserves one minute per card and accepts at most 1,440 minutes. */
export const maxCardsPerRound=1440;
/** One shared selection for the rendered count and the actual queue. */
export function reviewBatch(nodes:DeckNode[],items:ReviewItem[],
 selected:ReadonlySet<string>,quota:number){
 const byProject=new Map<string,DeckNode>(nodes.map(n=>[n.key,n]));
 const available=items.filter(item=>{
  const node=byProject.get('project:'+item.projectSlug);
  if(!node)return false;
  const choices=node.children.filter(c=>c.due>0);
  if(choices.length&&item.checkpointCode)
   return selected.has('cp:'+item.projectSlug+':'+item.checkpointCode);
  return selected.has(node.key);
 });
 const limit=Math.max(0,Math.trunc(Number.isFinite(quota)?quota:0));
 return {allDue:nodes.reduce((n,p)=>n+Math.max(0,p.due,p.children.reduce((sum,c)=>sum+Math.max(0,c.due),0)),0),
  eligible:available.length,batch:available.slice(0,limit)};
}
export function defaultSelection(nodes:DeckNode[]):Set<string>{
 return new Set(nodes.flatMap(n=>[...(n.due>0?[n.key]:[]),...n.children.filter(c=>c.due>0).map(c=>c.key)]));
}
/** The same shorter after-exam round on Today and in the Review hub. */
export function manageableReviewBatch(batch:readonly ReviewItem[],estimatedMinutes:number|null,roundCards:number,roundMinutes:number){
 const secondsPerCard=estimatedMinutes&&batch.length?Math.max(10,Math.ceil(estimatedMinutes*60/batch.length)):45;
 return {batch:batch.slice(0,Math.min(roundCards,Math.floor(roundMinutes*60/secondsPerCard))),secondsPerCard};
}
