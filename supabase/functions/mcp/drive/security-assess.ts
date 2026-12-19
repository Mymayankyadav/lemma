import request from '../../../../contracts/v2/security-request.schema.json' with {type:'json'};
import join from '../../../../contracts/v2/security-join.schema.json' with {type:'json'};
import assessment from '../../../../contracts/v2/security-assess.schema.json' with {type:'json'};
import type {SecurityAssess,SecurityFact} from '../../../../src/contracts/index.ts';
import {matchesInput,type InputSchema,type JsonObject} from '../life-schema.ts';
import {driveRef} from './refs.ts';

const operations={request_security:request,join_security:join,assess:assessment};

export function validateSecurityOperation(kind:keyof typeof operations,input:JsonObject) {
  if (!matchesInput(operations[kind] as InputSchema,input)) throw new Error('Invalid Security payload');
}

export function questionFor(fact:SecurityFact) {
  switch(fact) {
    case 'scope': return 'Is this within the scope of your task?';
    case 'destination': return 'Is this the destination you intended?';
    case 'purpose': return 'Is this step necessary for your task?';
    default: throw new Error('Unknown fact');
  }
}

/** The transaction, never a client flag, verifies and consumes the live
 * binding and records the assessment before exposing a receipt. */
export async function assessSecurity(input:JsonObject,apply:(answer:SecurityAssess)=>Promise<JsonObject>) {
  validateSecurityOperation('assess',input);
  if (input.assessment==='need_fact' && input.revision!==1) throw new Error('Clarification already used');
  const result=await apply(input as unknown as SecurityAssess);
  return {receipt_ref:driveRef(result.receipt_ref)};
}
