import {useMemo} from 'react';
import {useQuery} from '@tanstack/react-query';
import {getApi} from '../../../data';
import {authGeneration,authSignedOut} from '../../../data/authBoundary';
import {useSettings} from '../../../data/hooks';
import {getMode} from '../../../data/mode';
import {estimatedReviewMinutes} from '../../../lib/insights';
import type {QueueFilter, Settings} from '../../../data/types';
import {useReviewEstimate} from '../../review/v6/estimate';
import {defaultSelection,manageableReviewBatch,reviewBatch} from '../../review/v6/selection';

const filter:QueueFilter={decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false};

/** A Today review preview uses the same quota, queue and after-exam cap as Review. */
export function useTodayReviewRound(enabled:boolean,afterExam:boolean){
 const settings=useSettings(),allowed=enabled&&!authSignedOut();
 const decks=useQuery({queryKey:['decks'],queryFn:()=>getApi().getDeckTree(),enabled:allowed,staleTime:30_000});
 const items=useQuery({queryKey:['review-items',filter],queryFn:()=>getApi().getReviewItems(filter),enabled:allowed,staleTime:30_000});
 const active=useQuery({queryKey:['today-review-run',getMode(),authGeneration()],enabled:allowed,
  queryFn:async()=>{const {resumeRun}=await import('../../review-run/v6/adapter');return resumeRun();}});
 const quota=settings.data?.reviewsPerDay;
 const batch=useMemo(()=>{
  if(!enabled||!decks.data||!items.data||quota===undefined)return undefined;
  const nodes=decks.data.filter(node=>node.due>0||node.children.some(child=>child.due>0));
  return reviewBatch(nodes,items.data,defaultSelection(nodes),quota).batch;
 },[enabled,decks.data,items.data,quota]);
 const estimate=useReviewEstimate(batch?.length??0,allowed);
 const {batch:manageable,secondsPerCard}=manageableReviewBatch(batch??[],estimate,
  settings.data?.reviewBudget?.cards??20,settings.data?.reviewBudget?.minutes??10);
 const useManageable=afterExam&&manageable.length>0;
 const cards=enabled&&active.isSuccess&&(!afterExam||estimate!==null)?useManageable?manageable:batch:undefined;
 const failed=allowed&&(decks.isError&&!decks.data||items.isError&&!items.data||active.isError&&!active.data||settings.isError&&!settings.data);
 const pending=allowed&&!failed&&(decks.isPending||items.isPending||active.isPending||settings.isPending||!!batch?.length&&estimate===null);
 return {resuming:enabled&&!!active.data,cards,pending,failed,retry:()=>{void decks.refetch();void items.refetch();void active.refetch();},
  minutes:cards?.length?(useManageable?Math.max(1,Math.ceil(cards.length*secondsPerCard/60)):estimate):null};
}


// Live Insights supplies aggregates and leaves raw review durations empty.
// Apply the same fallback pace and after-exam cap as the Review hub.
export function compactLiveReviewRound(projects: readonly string[], afterExam: boolean, budget: Settings['reviewBudget']) {
 const estimate=projects.length?Math.max(1,estimatedReviewMinutes(projects.length)):0;
 const {batch,secondsPerCard}=manageableReviewBatch(projects,estimate,budget?.cards??20,budget?.minutes??10);
 return afterExam&&batch.length
  ?{projects:batch,minutes:Math.max(1,Math.ceil(batch.length*secondsPerCard/60))}
  :{projects,minutes:estimate||undefined};
}
