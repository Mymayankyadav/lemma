import {useEffect,useSyncExternalStore} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {authGeneration,authOwner,onAccountChange} from '../../data/authBoundary';
import type {ApprovalInboxRow} from '../../data/approval-inbox';
import {browserRequestId} from './aiInboxModel';
import {getMode} from '../../data/mode';
import {readApprovalInbox,readAiSettings,readAiMail,readCaptureCounts,aiCommand,type AiCommand} from '../../data/ai-inbox';
import {captureSettingsOwner,settingsOwnerClient,useSettingsOwnerMutation} from '../settings/v8/settingsOwnerWrite';

function useAiScope(){
 const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
 const client=useQueryClient();
 useEffect(()=>onAccountChange(()=>client.removeQueries({queryKey:['ai-inbox']})),[client]);
 return {generation,owner:authOwner(),demo:getMode()==='demo'};
}
export function useApprovalInbox(enabled:boolean,includeMoney:boolean){
 const scope=useAiScope(),ownerScope=captureSettingsOwner();
 return useQuery({queryKey:['ai-inbox',scope.generation,'requests',includeMoney],enabled:enabled&&!scope.demo&&!!scope.owner,retry:false,gcTime:0,
  queryFn:async()=>{const {db,owner,verify}=await settingsOwnerClient(ownerScope);const rows=await readApprovalInbox(db,includeMoney,owner);verify();return rows;}});
}
export function useAiSettings(enabled:boolean,includeMoney=false){
 const scope=useAiScope(),ownerScope=captureSettingsOwner();
 return useQuery({queryKey:['ai-inbox',scope.generation,'settings',includeMoney],enabled:enabled&&!scope.demo&&!!scope.owner,retry:false,gcTime:0,
  queryFn:async()=>{const {db,owner,verify}=await settingsOwnerClient(ownerScope);const value=await readAiSettings(db,owner,includeMoney);verify();return value;}});
}
export function useAiMail(enabled:boolean,refs:string[]){
 const scope=useAiScope(),ownerScope=captureSettingsOwner();
 return useQuery({queryKey:['ai-inbox',scope.generation,'mail',refs],enabled:enabled&&!scope.demo&&!!scope.owner,retry:false,gcTime:0,
  queryFn:async()=>{const {db,owner,verify}=await settingsOwnerClient(ownerScope);const value=await readAiMail(db,owner,refs);verify();return value;}});
}
export function useAiCommand(){
 const cache=useQueryClient();
 return useSettingsOwnerMutation(async(command:AiCommand,scope)=>{
  const {db,verify}=await settingsOwnerClient(scope);const result=await aiCommand(db,command);verify();return result;
 },async()=>{await Promise.all(['ai-inbox','proposals','money','home','life-mail','life-needs-review','life-inbox','life-collections','calendar'].map(key=>cache.invalidateQueries({queryKey:[key]})));});
}

export function useCaptureCounts(id:string){
 const scope=useAiScope(),ownerScope=captureSettingsOwner();
 return useQuery({queryKey:['ai-inbox',scope.generation,'capture-counts',id],enabled:!scope.demo&&!!scope.owner,retry:false,gcTime:0,
  queryFn:async()=>{const {db,verify}=await settingsOwnerClient(ownerScope);const value=await readCaptureCounts(db,id);verify();return value;}});
}

export function useBrowserInboxAction(){
 const cache=useQueryClient();
 return useSettingsOwnerMutation(async({row,action}:{row:ApprovalInboxRow;action:'deny'|'allow'},scope)=>{
  const id=browserRequestId(row,Date.now());
  if(!id||row.family!=='browser')throw new Error('The request has expired or changed.');
  const {db,owner,verify}=await settingsOwnerClient(scope);
  if(!browserRequestId(row,Date.now()))throw new Error('The request has expired.');
  const handoff=action==='allow'||row.preview.on_phone;
  const {data,error}=handoff?await db.rpc('today_needs_you_open_approval',{p_expected_owner:owner,p_approval_id:id}):
   await db.rpc('today_needs_you_approval',{p_expected_owner:owner,p_approval_id:id,p_operation_id:crypto.randomUUID(),p_undo:false});
  verify();
  if(error||data!==true)throw new Error('The request has changed.');
  return handoff?'Complete the '+(action==='deny'?'denial':'Allow once decision')+' on your enrolled phone.':'Request denied.';
 },async()=>{await Promise.all(['ai-inbox','home','life-needs-review'].map(key=>cache.invalidateQueries({queryKey:[key]})));});
}
