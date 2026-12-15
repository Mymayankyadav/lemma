import type {LifeDatabase} from '../life-gateway.ts';
import type {OAuthCaller} from '../life-profile.ts';
import {isObject,type JsonObject} from '../life-schema.ts';
import {driveCaller,driveRpc,requireDriveMember} from './records.ts';
import {driveRef} from './refs.ts';
import {canRequestSecurity,denyReasons,ownerReasons,securityRoute} from './security-route.ts';
import {assessSecurity,validateSecurityOperation} from './security-assess.ts';
import {releasedCase} from './security-case.ts';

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
      const actor=await requireDriveMember(db,caller,task,signal);
      validateSecurityOperation('request_security',input);
      if (!canRequestSecurity(actor.role,input.trigger)) throw new Error('Review unavailable');
      // Only a signed phone snapshot can establish the policy facts. A
      // caller's trigger can raise a review, never lower a stronger route.
      const {policy_facts:facts,derived_trigger:derived}=await rpc('drive_security_policy',task,{p_request:input});
      const known:readonly string[]=[...denyReasons,...ownerReasons];
      if (!Array.isArray(facts) || !facts.every(f=>typeof f==='string' && known.includes(f)) ||
          new Set(facts).size!==facts.length) throw new Error('Policy unavailable');
      const trusted=Object.fromEntries(facts.map(f=>[f,true]));
      if (derived!=null && derived!=='private_transfer' || input.trigger==='private_transfer' && derived!=='private_transfer')
        throw new Error('Invalid transfer reason');
      const route=securityRoute({...trusted,[String(input.trigger)]:true,private_transfer:derived==='private_transfer'});
      if (route.route!=='elevated') throw new Error('No review required');
      return rpc('drive_security_nominate',task,{p_request:{...input,trigger:route.reason}});
    },
    async join(task:string,input:JsonObject) {
      validateSecurityOperation('join_security',input);
      return rpc('drive_security_join',task,{p_ref:driveRef(input.ref)});
    },
    async next(task:string) {
      await requireDriveMember(db,caller,task,signal,['security']);
      return releasedCase(await rpc('drive_security_review',task,{p_answer:null}));
    },
    async assess(task:string,input:JsonObject) {
      return assessSecurity(input,answer=>rpc('drive_security_review',task,{p_answer:answer}));
    },
  };
}
