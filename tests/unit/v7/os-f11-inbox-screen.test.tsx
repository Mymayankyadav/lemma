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
const readFilters:unknown[][]=[];

beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers({now});publishAuth({id:owner});
 window.history.replaceState(null,'','/?demo=0&flags=aiInbox,money,v8Look,v12Look');
 locked=false;revealed=true;rows=[category];readFilters.length=0;
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 queries=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity,networkMode:'always'}}});
 vi.spyOn(moneyLock,'useMoneyLocked').mockImplementation(()=>locked);
 vi.spyOn(moneyReveal,'useAmountsRevealed').mockImplementation(()=>revealed);
 vi.spyOn(moneyQueries,'useMoneySnapshot').mockReturnValue({data:{settings:{blurAmounts:true}}} as never);
 const db={from:(table:string)=>{
  const filters:unknown[][]=[];let start=0,end=99;
  const query={select:()=>query,order:()=>query,eq:(key:string,value:unknown)=>{filters.push(['eq',key,value]);return query;},
   neq:(key:string,value:unknown)=>{filters.push(['neq',key,value]);return query;},in:()=>query,
   range:(first:number,last:number)=>{start=first;end=last;return query;},
   then:(resolve:(value:unknown)=>unknown)=>{
    readFilters.push([table,...filters]);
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
