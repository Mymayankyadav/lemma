import caseSchema from '../../../../contracts/v2/security-case.schema.json' with {type:'json'};
import statusSchema from '../../../../contracts/v2/security-appointment-status.schema.json' with {type:'json'};
import type {SecurityCase,AppointmentStatus} from '../../../../src/contracts/index.ts';
import {isObject,matchesInput,type InputSchema,type JsonObject} from '../life-schema.ts';
import {driveRef} from './refs.ts';
import type {SecurityTrigger} from './security-route.ts';

export function appointmentStatus(row:JsonObject):AppointmentStatus {
  const {kind,ref,epoch,state}=row;
  const status={kind,ref,epoch,state};
  if (!matchesInput(statusSchema as InputSchema,status)) throw new Error('Invalid appointment');
  return status as AppointmentStatus;
}

/** This is also the preview projection made under the SQL task lock. Read
 * only typed facts. Never interpolate the task goal or any browser content. */
export function securityCase(live:{effect:string;profile:string;trigger:SecurityTrigger}):SecurityCase {
  if (!['send','read_access','save','export','add'].includes(live.effect) ||
     !['private','personal'].includes(live.profile)) throw new Error('Unknown target');
  const preview={
    goal:'other',operation:live.effect==='send'?'upload':live.effect==='read_access'?'read':'save',
    sources:['task'],target_relation:'unknown',
    data_class:live.profile==='private'||live.trigger==='private_transfer'?'private':'personal',
    scope_match:'unknown',observations:[live.trigger],unknowns:['scope'],
  };
  return checkedCase(preview);
}

export function checkedCase(value:unknown):SecurityCase {
  if (!matchesInput(caseSchema as InputSchema,value)) throw new Error('Unrecognized Security evidence');
  return value as SecurityCase;
}

/** The phone and assessor get the exact preview, never the server binding.
 * The SQL reader rechecks epoch, digest, principal and deadline first. */
export function releasedCase(row:JsonObject) {
  if ((row.revision!==1 && row.revision!==2) || !isObject(row.case)) throw new Error('Invalid case');
  return {ref:driveRef(row.ref),revision:row.revision,case:checkedCase(row.case)};
}
