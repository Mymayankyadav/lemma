/** In-flight acknowledgements belong to a saved answer, not a mounted route visit.
 * A return to that round must await its first write before offering the item again.
 */
export interface GradeFlightIdentity {account:number;runId:string;itemId:string;version:number}
interface GradeFlight {identity:GradeFlightIdentity;settled:Promise<void>}
const flights=new Map<string,GradeFlight>();
const keyOf=(identity:GradeFlightIdentity)=>JSON.stringify([identity.account,identity.runId,identity.itemId,identity.version]);

export function beginGradeFlight(identity:GradeFlightIdentity):(()=>void)|null{
 const key=keyOf(identity);
 if(flights.has(key))return null;
 let resolve!:()=>void;
 const flight:GradeFlight={identity,settled:new Promise<void>(done=>{resolve=done;})};
 flights.set(key,flight);
 return ()=>{
  if(flights.get(key)===flight)flights.delete(key);
  resolve();
 };
}

export function pendingGradeFlight(account:number,runId:string):Promise<void>|null{
 const waiting=[...flights.values()].filter(flight=>flight.identity.account===account&&flight.identity.runId===runId);
 return waiting.length?Promise.all(waiting.map(flight=>flight.settled)).then(()=>undefined):null;
}
