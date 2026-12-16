import type {OAuthCaller} from '../life-profile.ts';
import type {LifeDatabase} from '../life-gateway.ts';
import {isObject, uuid, type JsonObject} from '../life-schema.ts';
import {driveRef} from './refs.ts';

export type DriveRole = 'main' | 'reviewer' | 'workspace' | 'security' | 'worker';
export type DrivePurpose = 'source' | 'derived' | 'checkpoint' | 'export';
export type DriveMember = {
  kind: 'participant'; ref: string; task: string; role: DriveRole;
  display_name: string; host_capabilities: string[]; state: 'active';
  epoch: number; joined: string; reports_to?: string;
};
export const driveRoles: readonly DriveRole[] = ['main','reviewer','workspace','security','worker'];

// Only a dedicated late capability withdrawal carries the update hint.
// Membership and other SQL denials remain opaque.
export class DrivePhoneUnavailable extends Error {}

export async function driveRpc(db: LifeDatabase, name: string, args: JsonObject, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  let result;
  try {
    const request = db.rpc(name,args);
    result = await (request.abortSignal?.(signal) ?? request);
  } catch (error) {
    signal.throwIfAborted();
    if (isObject(error) && error.code==='LD065') throw new DrivePhoneUnavailable();
    throw error;
  }
  signal.throwIfAborted();
  const {data,error} = result;
  if (isObject(error) && error.code==='LD065') throw new DrivePhoneUnavailable();
  if (name==='drive_security_review' && isObject(error) && error.code==='23505') throw new Error('Assessment conflict');
  if (error) throw new Error('Drive action refused');
  return data;
}

export function driveCaller(caller: OAuthCaller, task: string): JsonObject {
  if (!uuid.test(caller.owner) || !uuid.test(caller.client) || !uuid.test(caller.session) ||
      !Number.isSafeInteger(caller.expiresAt) || caller.expiresAt <= Date.now()/1000) {
    throw new Error('Verified Life caller required');
  }
  return {p_owner:caller.owner,p_client:caller.client,p_task:driveRef(task)};
}

export async function requireDriveMember(db: LifeDatabase, caller: OAuthCaller, task: string,
  signal: AbortSignal, roles?: readonly DriveRole[]): Promise<DriveMember> {
  const row = await driveRpc(db,'drive_task_member',driveCaller(caller,task),signal);
  if (!isObject(row) || row.kind !== 'participant' || row.task !== task || row.state !== 'active' ||
      typeof row.role !== 'string' || !driveRoles.includes(row.role as DriveRole) ||
      (roles && !roles.includes(row.role as DriveRole)) || typeof row.display_name !== 'string' ||
      !Array.isArray(row.host_capabilities) || !row.host_capabilities.every(v=>typeof v==='string') ||
      typeof row.epoch !== 'number' || !Number.isSafeInteger(row.epoch) || row.epoch < 1 ||
      typeof row.joined !== 'string' || !Number.isFinite(Date.parse(row.joined))) throw new Error('Drive membership refused');
  return {kind:'participant',ref:driveRef(row.ref),task:driveRef(row.task),role:row.role as DriveRole,
    display_name:row.display_name,host_capabilities:row.host_capabilities,state:'active',epoch:row.epoch,joined:row.joined,
    ...(row.reports_to === undefined ? {} : {reports_to:driveRef(row.reports_to)})};
}

export function driveRecords(db: LifeDatabase, caller: OAuthCaller, signal: AbortSignal) {
  const rpc = (name: string, task: string, args: JsonObject = {}) =>
    driveRpc(db,name,{...driveCaller(caller,task),...args},signal);
  return {
    member: (task: string) => requireDriveMember(db,caller,task,signal),
    async invite(task: string, input: {role: Exclude<DriveRole,'main'>; inputs: readonly string[];
      output: DrivePurpose | null; reportsTo: string | null}) {
      await requireDriveMember(db,caller,task,signal,['main']);
      return driveRef(await rpc('drive_task_invite',task,{p_role:input.role,p_inputs:input.inputs.map(driveRef),
        p_output:input.output,p_reports:input.reportsTo===null?null:driveRef(input.reportsTo)}));
    },
    // Reservation is the only pre-membership operation. It returns a requested
    // participant ref, never membership or grants. Only phone confirmation activates it.
    async join(task: string, token: string, name: string, capabilities: readonly string[]) {
      const result = await rpc('drive_task_join',task,{p_token:driveRef(token),p_name:name,p_capabilities:capabilities});
      if (result === null) throw new Error('Invitation unavailable');
      return {participant:driveRef(result),state:'requested' as const};
    },
    async sessionStart(task: string, browser: string) {
      await requireDriveMember(db,caller,task,signal,['main']);
      const result = await rpc('drive_task_session_start',task,{p_browser:driveRef(browser)});
      if (typeof result !== 'number' || !Number.isSafeInteger(result) || result<1) throw new Error('Invalid session receipt');
      return {generation:result};
    },
    async sessionEnd(task: string, reason: string) {
      await requireDriveMember(db,caller,task,signal,['main']);
      if (await rpc('drive_task_session_end',task,{p_reason:reason}) !== true) throw new Error('Session unavailable');
    },
  };
}

/** Separate device-channel adapter. Never construct it from MCP arguments or
 * OAuthCaller: OS-L64 must supply the owner only after device signature verification. */
export function driveOwnerRecords(db: LifeDatabase, verifiedOwner: string, signal: AbortSignal) {
  if (!uuid.test(verifiedOwner)) throw new Error('Verified device owner required');
  const rpc = (name: string, args: JsonObject) => driveRpc(db,name,{p_owner:verifiedOwner,...args},signal);
  const result = async (name: string,args: JsonObject) => {
    if (await rpc(name,args) !== true) throw new Error('Drive owner action refused');
  };
  return {
    async create(input: {title: string; goal: string; brief: string | null; retention: string}) {
      return driveRef(await rpc('drive_task_create',{p_title:input.title,p_goal:input.goal,p_brief:input.brief,p_retention:input.retention}));
    },
    confirm: (task: string,participant: string,approve: boolean) => result('drive_task_confirm_participant',
      {p_task:driveRef(task),p_participant:driveRef(participant),p_approve:approve}),
    revoke: (task: string,participant: string) => result('drive_task_revoke',
      {p_task:driveRef(task),p_participant:driveRef(participant)}),
    stop: (task: string,reason: string) => result('drive_task_stop',{p_task:driveRef(task),p_reason:reason}),
    async grant(task: string,participant: string,generation: number,input: {resource:'file'|'site'|'case';ref:string;
      access:'read'|'upload'|'offer'|'read_page';expires:string}) {
      return driveRef(await rpc('drive_task_grant',{p_task:driveRef(task),p_participant:driveRef(participant),p_generation:generation,
        p_resource:input.resource,p_resource_ref:driveRef(input.ref),p_access:input.access,p_expires:input.expires}));
    },
    revokeGrant: (task: string,grant: string) => result('drive_task_revoke_grant',{p_task:driveRef(task),p_grant:driveRef(grant)}),
    approveOutput: (task: string,participant: string,generation: number,purpose: DrivePurpose | null) => result('drive_task_approve_output',
      {p_task:driveRef(task),p_participant:driveRef(participant),p_generation:generation,p_kind:purpose}),
    async invite(task: string, input: {role: DriveRole; inputs: readonly string[]; output: DrivePurpose | null; reportsTo: string | null}) {
      return driveRef(await rpc('drive_task_invite',{p_task:driveRef(task),p_client:null,p_role:input.role,
        p_inputs:input.inputs.map(driveRef),p_output:input.output,p_reports:input.reportsTo===null?null:driveRef(input.reportsTo)}));
    },
  };
}
