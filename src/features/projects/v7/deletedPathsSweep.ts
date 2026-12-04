import type {LemmaApi} from '../../../data/api';

/** N299 (review of 1ea87e6): erase every path whose 7 days in Deleted are over, in the server's bounded batches, then
 *  remove purged paths' files. Paths calls this whenever it opens and whenever the app returns to the foreground; one
 *  sweep runs per owner at a time (a second call joins it), and a failed sweep leaves the next call free to retry. */
export type DeletedPathsApi=Pick<LemmaApi,'purgeExpiredProjects'|'removeDeletedPathFiles'>;
export interface SweepResult{purged:number;filesPending:number}
const running=new Map<string,Promise<SweepResult>>();
export function sweepDeletedPaths(api:DeletedPathsApi,owner:string,maxBatches=20):Promise<SweepResult>{
 const current=running.get(owner);
 if(current)return current;
 const run=(async()=>{
  let purged=0;
  for(let batch=0;batch<maxBatches;batch++){
   const result=await api.purgeExpiredProjects();
   purged+=result.purged;
   // Stop when nothing is due, or when nothing more could be erased (paths restored meanwhile).
   if(result.remaining<=0||result.purged===0)break;
  }
  return {purged,filesPending:await api.removeDeletedPathFiles()};
 })().finally(()=>running.delete(owner));
 running.set(owner,run);
 return run;
}
