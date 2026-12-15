import type {LifeDatabase} from '../life-gateway.ts';
import type {OAuthCaller} from '../life-profile.ts';
import {isObject,type JsonObject} from '../life-schema.ts';
import {driveCaller,driveRpc,requireDriveMember} from './records.ts';
import {driveRef} from './refs.ts';
import {securityRoute,securityTriggers,type SecurityTrigger} from './security-route.ts';

/** Invitation reservation is deliberately outside ordinary membership.
 * SQL locks the task and checks the verified connection, not a claimed role.
 * A receipt retry can succeed after the one-case appointment has ended. */
export function driveSecurity(db:LifeDatabase,caller:OAuthCaller,signal:AbortSignal) {
  const rpc=async(name:string,task:string,args:JsonObject)=>{
    const data=await driveRpc(db,name,{...driveCaller(caller,task),...args},signal);
    if (!isObject(data)) throw new Error('Review unavailable');
    return data;
  };
  return {
    async request(task:string,input:JsonObject) {
      await requireDriveMember(db,caller,task,signal,['main','reviewer','workspace']);
      if (input.kind!=='request_security' || Object.keys(input).length!==5 ||
        !securityTriggers.includes(input.trigger as SecurityTrigger) || !Number.isSafeInteger(input.revision) ||
        typeof input.digest!=='string' || !/^[a-f0-9]{64}$/.test(input.digest)) throw new Error('Invalid review');
      driveRef(input.ref);
      if (securityRoute({[String(input.trigger)]:true}).route!=='elevated') throw new Error('No review required');
      return rpc('drive_security_nominate',task,{p_request:input});
    },
    async join(task:string,input:JsonObject) {
      if (input.kind!=='join_security' || Object.keys(input).length!==2) throw new Error('Invitation required');
      return rpc('drive_security_join',task,{p_ref:driveRef(input.ref)});
    },
    async next(task:string) {
      await requireDriveMember(db,caller,task,signal,['security']);
      return rpc('drive_security_review',task,{p_answer:null});
    },
    async assess(task:string,input:JsonObject) {
      if (input.kind!=='assess') throw new Error('Assessment required');
      return rpc('drive_security_review',task,{p_answer:input});
    },
  };
}
