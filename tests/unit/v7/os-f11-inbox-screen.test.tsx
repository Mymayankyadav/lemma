import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {ApprovalInboxRow} from '../../../src/data/approval-inbox';
import {publishAuth} from '../../../src/data/authBoundary';
import * as moneyQueries from '../../../src/data/money/queries';
import * as moneyLock from '../../../src/features/money/appLock';
import * as moneyReveal from '../../../src/features/money/amountReveal';
import * as ownerWrites from '../../../src/features/settings/v8/settingsOwnerWrite';
import AiInbox from '../../../src/features/proposals/AiInbox';
import type {SpendingAccount} from '../../../src/features/proposals/aiInboxModel';

const owner='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
const capture='33333333-3333-4333-8333-333333333333';
const now=new Date('2026-12-15T10:00:00Z');
const category:ApprovalInboxRow={request_id:'money:'+id,family:'money',kind:'categorise',title:'Purchase category',
 summary:'Review this purchase',origin_item_ref:null,origin_label:'Money',run_id:null,created_by_client:null,confidence:null,
 status:'pending',live:false,expires_at:null,decided_by:null,undo_until:null,created_at:now.toISOString(),
 preview:{family:'money',kind:'categorise',id,version:1,effects:[],citations:[],patch:{items:[{entryNo:17,categoryKey:'books'}]},
  transactions:[{entry_no:17,merchant:'Private bookshop',value_on:'2026-12-14',amount_minor:-45000,currency:'INR',
   categories:[{label:'Books',amount_minor:null}]}]}};
let host:HTMLDivElement,root:Root,queries:QueryClient,locked:boolean,revealed:boolean,rows:ApprovalInboxRow[];
let accounts:SpendingAccount[],accountStatus:'loading'|'error'|'ready',inboxFailed:boolean,rpc:ReturnType<typeof vi.fn>,reloadAccounts:ReturnType<typeof vi.fn>;
const accountId='44444444-4444-4444-8444-444444444444',secondAccount='55555555-5555-4555-8555-555555555555';
const spending=(account?:string,key=id):ApprovalInboxRow=>({...category,request_id:'ai:'+key,kind:'spending',title:'Receipt spending',origin_label:'Mail',
 preview:{family:'money',kind:'spending',id:key,payload:{merchant:'Kiosk 3',value_on:'2026-12-02',amount_minor:1000,
  evidence:{kind:'receipt',fields:['amount','date','merchant']},...(account?{account_id:account}:{})},answer:null}});
const readFilters:unknown[][]=[];

beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers({now});publishAuth({id:owner});
 window.history.replaceState(null,'','/?demo=0&flags=aiInbox,money,v8Look,v12Look');
 locked=false;revealed=true;rows=[category];inboxFailed=false;readFilters.length=0;
 accounts=[{id:accountId,label:'Owner wallet',archived:false},{id:secondAccount,label:'Owner bank',archived:false}];accountStatus='ready';reloadAccounts=vi.fn();
 rpc=vi.fn(async(_name:string,args:Record<string,unknown>)=>{
  rows=rows.map(row=>row.request_id===args.p_request_id?{...row,status:args.p_decision==='approve'?'approved':'rejected',decided_by:'owner'}:row);
  return {data:{status:args.p_decision==='approve'?'approved':'rejected'},error:null};
 });
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 queries=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity,networkMode:'always'}}});
 vi.spyOn(moneyLock,'useMoneyLocked').mockImplementation(()=>locked);
 vi.spyOn(moneyReveal,'useAmountsRevealed').mockImplementation(()=>revealed);
 vi.spyOn(moneyQueries,'useMoneySnapshot').mockImplementation(()=>({data:{settings:{blurAmounts:true},accounts},
  isSuccess:accountStatus==='ready',isError:accountStatus==='error',refetch:reloadAccounts} as never));
 const db={rpc,from:(table:string)=>{
  const filters:unknown[][]=[];let start=0,end=99;
  const query={select:()=>query,order:()=>query,eq:(key:string,value:unknown)=>{filters.push(['eq',key,value]);return query;},
   neq:(key:string,value:unknown)=>{filters.push(['neq',key,value]);return query;},in:()=>query,
   range:(first:number,last:number)=>{start=first;end=last;return query;},
   then:(resolve:(value:unknown)=>unknown)=>{
    readFilters.push([table,...filters]);
    if(table==='approval_inbox'&&inboxFailed)return Promise.resolve({data:null,error:new Error('Inbox unavailable')}).then(resolve);
    const data=table==='approval_inbox'?rows.filter(row=>!filters.some(filter=>filter[0]==='neq'&&filter[1]==='family'&&row.family===filter[2])).slice(start,end+1)
     :table==='quick_captures'?[{id:capture,created_at:now.toISOString(),attachments:[]}]:[];
    return Promise.resolve({data:structuredClone(data),error:null}).then(resolve);
   }};
  return query;
 }};
 vi.spyOn(ownerWrites,'settingsOwnerClient').mockResolvedValue({db,owner,sessionId:'test',verify:()=>{}} as never);
});
afterEach(async()=>{
 await act(async()=>root.unmount());queries.clear();host.remove();publishAuth(null);
 window.history.replaceState(null,'','/');vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();
});
async function render(){
 await act(async()=>root.render(<QueryClientProvider client={queries}><MemoryRouter><AiInbox/></MemoryRouter></QueryClientProvider>));
 await act(async()=>{await vi.advanceTimersByTimeAsync(20);});
}
const button=(label:string)=>[...host.querySelectorAll('button')].find(item=>item.textContent===label);
const statuses=(role:'status'|'alert')=>[...host.querySelectorAll(`[role="${role}"]`)].filter(item=>!item.closest('[aria-hidden="true"]'));
function look(v12:boolean){window.history.replaceState(null,'','/?demo=0&flags=aiInbox,money,v8Look'+(v12?',v12Look':''));}
async function click(label:string){await act(async()=>{button(label)!.click();await vi.advanceTimersByTimeAsync(20);});}
async function choose(value:string,index=0){
 const select=host.querySelectorAll('select')[index];
 await act(async()=>{select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));});
}

describe('OS-F11 categorise preview screen boundaries',()=>{
 it('removes resolved Money facts and actions on Hide or lock and filters the locked read',async()=>{
  await render();
  expect(host.querySelector('[aria-label="Categorisation preview"]')?.textContent).toContain('Private bookshop');
  expect(host.textContent).toContain('450.00');
  revealed=false;await render();
  expect(host.textContent).toContain('amounts hidden');
  expect(host.textContent).not.toContain('Private bookshop');
  expect(host.textContent).not.toContain('450.00');
  expect(host.querySelector('[aria-label="Categorisation preview"]')).toBeNull();
  expect([...host.querySelectorAll('button')].some(button=>['Approve','Dismiss'].includes(button.textContent??''))).toBe(false);
  revealed=true;await render();
  expect(host.textContent).toContain('Private bookshop');
  locked=true;await render();
  expect(host.textContent).toContain('Unlock Money to review its requests');
  expect(host.textContent).not.toContain('Private bookshop');
  expect(host.textContent).not.toContain('Purchase category');
  expect(host.querySelector('[aria-label="Categorisation preview"]')).toBeNull();
  expect(readFilters).toContainEqual(['approval_inbox',['neq','family','money']]);
  expect(moneyQueries.useMoneySnapshot).toHaveBeenLastCalledWith(false);
 });
 it('withholds capture bulk approval when one category request has an incomplete ledger preview',async()=>{
  rows=[{...category,origin_item_ref:'capture:'+capture},{...category,request_id:'money:'+owner,origin_item_ref:'capture:'+capture,
   preview:{...category.preview,transactions:[]}} as ApprovalInboxRow];
  await render();
  expect(host.textContent).toContain('From your quick capture');
  expect(host.textContent).toContain('Transaction details unavailable');
  const labels=[...host.querySelectorAll('button')].map(button=>button.textContent);
  expect(labels.filter(label=>label==='Approve')).toHaveLength(1);
  expect(labels.filter(label=>label==='Dismiss')).toHaveLength(2);
  expect(labels).not.toContain('Approve both');expect(labels).not.toContain('Approve all');
  expect(readFilters).toContainEqual(['quick_captures',['eq','user_id',owner]]);
 });
});

describe('OS-F11 spending account approval',()=>{
 it('completes the existing missing-account receipt through the owner decision RPC',async()=>{
  rows=[spending()];accounts.push({id:'archived',label:'Old account',archived:true});
  await render();
  const select=host.querySelector('select')!;
  expect(select.value).toBe('');expect([...select.options].map(option=>option.text)).toEqual(['Choose an account','Owner wallet','Owner bank']);
  expect(button('Approve')?.disabled).toBe(true);expect(button('Dismiss')?.disabled).toBe(false);
  await choose(accountId);expect(button('Approve')?.disabled).toBe(false);
  await click('Approve');
  expect(rpc).toHaveBeenCalledExactlyOnceWith('approval_decide',{p_request_id:'ai:'+id,p_decision:'approve',p_edits:{account_id:accountId}});
  expect(rows[0].status).toBe('approved');
  expect(ownerWrites.settingsOwnerClient).toHaveBeenCalledWith(expect.objectContaining({owner}));
 });
 it.each([true,false])('settles missing, stale and unavailable accounts at the parent with v12=%s',async(v12)=>{
  look(v12);
  rows=[{...spending(accountId),origin_item_ref:'capture:'+capture},{...spending(undefined,owner),origin_item_ref:'capture:'+capture}];
  await render();expect(button('Approve both')).toBeUndefined();
  expect(host.querySelector('main')?.dataset.v12).toBe(String(v12));
  expect([...host.querySelectorAll('button')].filter(item=>item.textContent==='Approve').map(item=>item.disabled)).toEqual([false,true]);
  accounts=[];await render();expect(button('Approve')?.disabled).toBe(true);
  expect(host.textContent).toContain('Add an account');expect(button('Dismiss')?.disabled).toBe(false);
  accountStatus='loading';await render();
  expect(statuses('status')).toHaveLength(1);expect(statuses('status')[0].getAttribute('aria-label')).toBe('Loading Inbox');
  expect(statuses('alert')).toHaveLength(0);expect(host.textContent).not.toContain('Receipt spending');
  expect(host.textContent).not.toContain('From your quick capture');expect(host.textContent).not.toContain('No requests yet');
  expect(host.querySelector('select')).toBeNull();expect(button('Approve')).toBeUndefined();expect(button('Dismiss')).toBeUndefined();
  accountStatus='error';await render();
  expect(statuses('status')).toHaveLength(0);expect(statuses('alert')).toHaveLength(1);
  expect(statuses('alert')[0].textContent).toContain('Inbox could not load');
  expect(host.textContent).not.toContain('Receipt spending');expect(host.querySelector('select')).toBeNull();
  expect(button('Approve both')).toBeUndefined();expect(button('Dismiss')).toBeUndefined();
  await click('Try again');expect(reloadAccounts).toHaveBeenCalledOnce();
  accountStatus='ready';await render();
  expect(host.textContent).toContain('Add an account');expect(button('Dismiss')?.disabled).toBe(false);
  await click('Dismiss');expect(rpc).toHaveBeenCalledExactlyOnceWith('approval_decide',{p_request_id:'ai:'+id,p_decision:'reject'});
 });
 it.each([true,false])('shows one parent error and retries each failed dependency with v12=%s',async(v12)=>{
  look(v12);rows=[spending()];inboxFailed=true;accountStatus='loading';
  await render();expect(statuses('alert')).toHaveLength(1);expect(statuses('status')).toHaveLength(0);
  expect(host.textContent).not.toContain('Receipt spending');expect(host.querySelector('select')).toBeNull();
  accountStatus='error';await render();
  const reads=readFilters.filter(([table])=>table==='approval_inbox').length;
  inboxFailed=false;await click('Try again');
  expect(reloadAccounts).toHaveBeenCalledOnce();
  expect(readFilters.filter(([table])=>table==='approval_inbox')).toHaveLength(reads+1);
  expect(statuses('alert')).toHaveLength(1);expect(host.textContent).not.toContain('Receipt spending');
  accountStatus='ready';await render();
  expect(statuses('alert')).toHaveLength(0);expect(statuses('status')).toHaveLength(0);
  expect(host.textContent).toContain('Receipt spending');expect(host.querySelector('select')?.value).toBe('');
  expect(button('Approve')?.disabled).toBe(true);expect(button('Dismiss')?.disabled).toBe(false);
 });
 it.each([true,false])('waits for account settings before selecting the empty state with v12=%s',async(v12)=>{
  look(v12);rows=[];revealed=false;accountStatus='loading';
  await render();expect(statuses('status')).toHaveLength(1);expect(statuses('alert')).toHaveLength(0);
  expect(host.textContent).not.toContain('No requests yet');expect(host.textContent).not.toContain('Review hidden amounts');
  accountStatus='error';await render();expect(statuses('status')).toHaveLength(0);expect(statuses('alert')).toHaveLength(1);
  expect(host.textContent).not.toContain('No requests yet');expect(host.textContent).not.toContain('Review hidden amounts');
  accountStatus='ready';await render();expect(statuses('status')).toHaveLength(0);expect(statuses('alert')).toHaveLength(0);
  expect(host.textContent).toContain('No requests yet');expect(host.textContent).toContain('Review hidden amounts');
 });
 it.each(['locked','disabled'] as const)('does not wait on excluded Money data when Money is %s',async(boundary)=>{
  rows=[{...category,family:'life',kind:'task',title:'Independent Life task',preview:{payload:{title:'Independent Life task'}}}];
  if(boundary==='locked')locked=true;
  else window.history.replaceState(null,'','/?demo=0&flags=aiInbox,v8Look,v12Look');
  for(const state of ['loading','error'] as const){
   accountStatus=state;await render();
   expect(statuses('status')).toHaveLength(0);expect(statuses('alert')).toHaveLength(0);
   expect(host.textContent).toContain('Independent Life task');expect(host.querySelector('select')).toBeNull();
  }
  expect(moneyQueries.useMoneySnapshot).toHaveBeenLastCalledWith(false);
 });
 it('never bulk-approves an original account while the owner is changing a row',async()=>{
  rows=[{...spending(accountId),origin_item_ref:'capture:'+capture},{...spending(accountId,owner),origin_item_ref:'capture:'+capture}];
  await render();expect(button('Approve both')).toBeDefined();
  await choose(secondAccount);expect(button('Approve both')).toBeUndefined();
  await choose('');expect(button('Approve both')).toBeUndefined();expect(button('Approve')?.disabled).toBe(true);
  await choose(accountId);expect(button('Approve both')).toBeDefined();
  await click('Edit fields');expect(button('Approve both')).toBeUndefined();
  await click('Cancel edits');expect(button('Approve both')).toBeDefined();expect(rpc).not.toHaveBeenCalled();
 });
 it('rechecks the current account list before the second command in a bulk decision',async()=>{
  rows=[{...spending(accountId),origin_item_ref:'capture:'+capture},{...spending(accountId,owner),origin_item_ref:'capture:'+capture}];
  let release!:(result:unknown)=>void;
  rpc.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  vi.spyOn(window,'confirm').mockReturnValue(true);
  await render();await click('Approve both');expect(rpc).toHaveBeenCalledTimes(1);
  accounts=[];await render();
  await act(async()=>{release({data:{status:'approved'},error:null});await vi.advanceTimersByTimeAsync(50);});
  expect(rpc).toHaveBeenCalledTimes(1);expect(host.textContent).toContain('A decision could not be confirmed');
 });
 it.each(['loading','error'] as const)('stops later Money bulk decisions when the parent becomes %s',async(state)=>{
  rows=[{...category,origin_item_ref:'capture:'+capture},{...category,request_id:'money:'+owner,origin_item_ref:'capture:'+capture}];
  let release!:(result:unknown)=>void;
  rpc.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  vi.spyOn(window,'confirm').mockReturnValue(true);
  await render();await click('Approve both');expect(rpc).toHaveBeenCalledTimes(1);
  accountStatus=state;await render();expect(button('Approve both')).toBeUndefined();expect(host.querySelector('.ai-inbox-row details')).toBeNull();
  await act(async()=>{release({data:{status:'approved'},error:null});await vi.advanceTimersByTimeAsync(50);});
  expect(rpc).toHaveBeenCalledTimes(1);
  accountStatus='ready';await render();expect(host.textContent).toContain('A decision could not be confirmed');
 });
 it('removes account choices and approval actions on Hide, lock and owner change',async()=>{
  rows=[spending()];await render();await choose(accountId);
  revealed=false;await render();expect(host.querySelector('select')).toBeNull();expect(host.textContent).not.toContain('Owner wallet');
  expect(button('Approve')).toBeUndefined();expect(button('Dismiss')).toBeUndefined();
  revealed=true;await render();expect(host.querySelector('select')?.value).toBe(accountId);
  locked=true;await render();expect(host.querySelector('select')).toBeNull();expect(host.textContent).not.toContain('Kiosk 3');
  locked=false;accounts=[{id:secondAccount,label:'Second owner wallet',archived:false}];
  await act(async()=>publishAuth({id:capture}));await render();
  expect(host.querySelector('select')?.value).toBe('');expect(host.textContent).not.toContain('Owner wallet');
  expect(button('Approve')?.disabled).toBe(true);expect(rpc).not.toHaveBeenCalled();
 });
});
