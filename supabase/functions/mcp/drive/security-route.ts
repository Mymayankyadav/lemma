export const denyReasons=['prohibited_destination','revoked_grant','raw_secrets','off_task_disclosure','untrusted_only'] as const;
export const ownerReasons=['payment','order','final_declaration','submission','human_check','unsupported_sign_in','unverifiable_effect'] as const;
export const securityTriggers=['private_transfer','combined_disclosure','untrusted_influence','conflicting_evidence','owner_request'] as const;
export type SecurityTrigger=typeof securityTriggers[number];
type RuleFacts=Partial<Record<typeof denyReasons[number]|typeof ownerReasons[number]|SecurityTrigger,boolean>>;

/** Evaluate trusted policy facts before considering an optional review.
 * A chat may request review but cannot lower any of the policy results. */
export function securityRoute(facts:RuleFacts) {
  for(const reason of denyReasons) if(facts[reason]) return {route:'deny' as const,reason};
  for(const reason of ownerReasons) if(facts[reason]) return {route:'owner_only' as const,reason};
  for(const reason of securityTriggers) if(facts[reason]) return {route:'elevated' as const,reason};
  return {route:'routine' as const};
}

// Only the Owner's registered Main conversation can raise an Owner request.
// Other participants may request review, never claim to speak for the Owner.
export function canRequestSecurity(role:string,trigger:unknown):boolean {
  return securityTriggers.some(reason=>reason===trigger) &&
    (role==='main' || role==='workspace' || role==='reviewer' || role==='worker') &&
    (role==='main' || trigger!=='owner_request');
}
