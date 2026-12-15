import {describe,expect,it} from 'vitest';
import type {ApprovalInboxRow} from '../../../src/data/approval-inbox';
import {appliedByAi,canDecide,canUndo,captureRequestCounts,secondsRemaining,splitInbox} from '../../../src/features/proposals/aiInboxModel';

const now=Date.parse('2026-12-15T00:00:00Z');
const row=(id:string,patch:Partial<ApprovalInboxRow>={}):ApprovalInboxRow=>({
 request_id:'life:'+id,family:'life',kind:'task',title:'Example',summary:'A task',origin_item_ref:null,origin_label:'Mail',
 run_id:null,created_by_client:null,confidence:null,status:'pending',live:false,expires_at:null,decided_by:null,undo_until:null,
 created_at:'2026-12-14T00:00:00Z',preview:{family:'life',kind:'task',id,payload:{}},...patch,
} as ApprovalInboxRow);

describe('OS-F11 unified Inbox',()=>{
 it('classifies only approved policy and explicit AI decisions as applied by AI',()=>{
  const owner=row('owner',{status:'approved',decided_by:'owner'});
  const policy=row('policy',{status:'approved',decided_by:'policy:p'});
  const onRequest=row('request',{status:'approved',decided_by:'ai_on_request'});
  const pending=row('pending',{decided_by:'policy:p'});
  expect([owner,policy,onRequest,pending].map(appliedByAi)).toEqual([false,true,true,false]);
  expect(splitInbox([owner,policy,onRequest,pending],now).applied).toEqual([policy,onRequest]);
 });
 it('never gives generic decide to access/browser and expires pending live requests',()=>{
  expect(canDecide(row('a',{family:'access'}),now)).toBe(false);
  expect(canDecide(row('b',{family:'browser'}),now)).toBe(false);
  expect(canDecide(row('c',{expires_at:new Date(now).toISOString()}),now)).toBe(false);
  expect(canDecide(row('d'),now)).toBe(true);
  expect(secondsRemaining(new Date(now+61000).toISOString(),now)).toBe('1:01');
 });
 it('uses server undo window, not creation time, and groups capture requests',()=>{
  const source='capture:x';
  const approved=row('a',{origin_item_ref:source,status:'approved',decided_by:'ai_on_request',undo_until:new Date(now+1).toISOString()});
  const pending=row('b',{origin_item_ref:source});
  const live=row('c',{live:true,expires_at:new Date(now+1000).toISOString()});
  const result=splitInbox([approved,pending,live],now);
  expect(result.live).toEqual([live]);
  expect(result.captures.get(source)).toEqual([pending]);
  expect(canUndo(approved,now)).toBe(true);
  expect(canUndo(approved,now+1)).toBe(false);
  expect(captureRequestCounts([approved,pending,live],'x')).toEqual({total:2,applied:1});
 });
 it('requires complete spending and a current owner account while retaining Dismiss',()=>{
  const account={id:'11111111-1111-4111-8111-111111111111',label:'Wallet',archived:false};
  const spending=row('spend-4',{request_id:'ai:spend-4',family:'money',kind:'spending',
   preview:{family:'money',kind:'spending',id:'spend-4',payload:{merchant:'Kiosk 3',value_on:'2026-12-02',amount_minor:1000},answer:null}});
  expect(canDecide(spending,now,'approve',[account])).toBe(false);
  expect(canDecide(spending,now,'reject',[])).toBe(true);
  expect(canDecide(spending,now,'approve',[account],{account_id:account.id})).toBe(true);
  for(const edits of [{account_id:'foreign'},{account_id:''},{account_id:account.id,amount_minor:0},
   {account_id:account.id,merchant:' '},{account_id:account.id,value_on:'2026-02-30'}])
   expect(canDecide(spending,now,'approve',[account],edits)).toBe(false);
  expect(canDecide(spending,now,'approve',[{...account,archived:true}],{account_id:account.id})).toBe(false);
  expect(canDecide(spending,now,'approve',[],{account_id:account.id})).toBe(false);
 });
});
