import type {LifeDatabase} from '../life-gateway.ts';
import type {LifeCallResult,OAuthCaller} from '../life-profile.ts';
import type {JsonObject} from '../life-schema.ts';
import {driveContext,denied} from './tool-context.ts';

// The dispatch boundary remains closed until Part B supplies the handler.
export async function driveWorkspace(db:LifeDatabase,caller:OAuthCaller,_key:string,args:JsonObject,
  signal:AbortSignal):Promise<LifeCallResult> {
  await driveContext(db,caller,'drive_workspace',args,signal).catch(()=>null);
  return denied;
}
