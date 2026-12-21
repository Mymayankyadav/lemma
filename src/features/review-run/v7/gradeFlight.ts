import {beginGradeFlight} from '../inFlightGrade';
import {confirmGrade,type GradeIntent} from './gradeIntent';

type Confirmation=Awaited<ReturnType<typeof confirmGrade>>;
const confirmations=new Map<string,Promise<Confirmation>>();

/** Fresh grades, retries and restored intents all own the same pending answer.
 * Keep the reservation through receipt verification and share an active replay.
 */
export function confirmGradeFlight(account:number,intent:GradeIntent):Promise<Confirmation>{
 const identity={account,runId:intent.runId,itemId:intent.itemId,version:intent.runVersion};
 const key=JSON.stringify([account,intent.runId,intent.itemId,intent.runVersion]);
 const existing=confirmations.get(key);
 if(existing)return existing;
 const finish=beginGradeFlight(identity);
 if(!finish)return Promise.reject(Error('This answer is still being saved. Reopen the round to confirm it.'));
 const confirmation=Promise.resolve().then(()=>confirmGrade(intent)).finally(()=>{
  confirmations.delete(key);
  finish();
 });
 confirmations.set(key,confirmation);
 return confirmation;
}
