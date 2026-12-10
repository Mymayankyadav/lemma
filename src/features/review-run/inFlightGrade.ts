/** Pending writes belong to their account and run across route visits.
 * Restore reads wait for acknowledgement; command readbacks never wait on themselves.
 */
interface RunFlightIdentity {account:number;runId:string}
export interface GradeFlightIdentity extends RunFlightIdentity {itemId:string;version:number}
interface GradeFlight {identity:RunFlightIdentity;settled:Promise<void>}
const flights=new Map<string|symbol,GradeFlight>();
const keyOf=(identity:GradeFlightIdentity)=>JSON.stringify([identity.account,identity.runId,identity.itemId,identity.version]);

function reserveFlight(key:string|symbol,identity:RunFlightIdentity):()=>void{
 let resolve!:()=>void;
 const flight:GradeFlight={identity,settled:new Promise<void>(done=>{resolve=done;})};
 flights.set(key,flight);
 return ()=>{
  if(flights.get(key)===flight)flights.delete(key);
  resolve();
 };
}

export function beginGradeFlight(identity:GradeFlightIdentity):(()=>void)|null{
 const key=keyOf(identity);
 return flights.has(key)?null:reserveFlight(key,identity);
}

/** Observe each command independently, including a queued Undo inside a grade. */
export async function trackRunMutation<T>(account:number,runId:string,write:()=>Promise<T>):Promise<T>{
 const finish=reserveFlight(Symbol(),{account,runId});
 try{return await write();}finally{finish();}
}

export function pendingGradeFlight(account:number,runId:string):Promise<void>|null{
 const waiting=[...flights.values()].filter(flight=>flight.identity.account===account&&flight.identity.runId===runId);
 return waiting.length?Promise.all(waiting.map(flight=>flight.settled)).then(()=>undefined):null;
}

/** A resumed or target-selected round may only reveal its identity after a lookup. */
export async function waitForRunMutations(account:number,runId:string):Promise<void>{
 let waiting=pendingGradeFlight(account,runId);
 while(waiting){await waiting;waiting=pendingGradeFlight(account,runId);}
}
