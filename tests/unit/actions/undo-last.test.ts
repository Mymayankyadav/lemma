import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {run,mayEnter} from '../../../src/actions/run';
import {asksForUndo,readLastChange,undoLastWords,type LastChange} from '../../../src/actions/undoLast';
import * as client from '../../../src/data/live/client';
import * as auth from '../../../src/data/authBoundary';
import {lines} from '../../../src/data/line/lines';
import {getQuickCaptureApi} from '../../../src/data/quick-captures';
import {undoLastLines} from './lookLines';

const original=location.href;
const now=new Date('2026-12-23T10:10:00Z'),at='2026-12-23T09:10:00Z';
const input={page:'/',zone:'Asia/Kolkata',source:'typed',known:{},clock:now} as const;
const context={zone:input.zone,getLocation:()=>input.page,navigate:vi.fn(),now:()=>now};
const reading=(lastChange?:LastChange|null)=>read('undo that',{...input,known:{lastChange}});
const row={no:41,created_at:at,source:'app',tool:'task_command',summary:'Call home',user_id:'owner',
  undoes:null,undone_by:null,action_changes:[{table_name:'tasks'}]};

function live() {
  history.replaceState({},'', '/?demo=0&flags=lineLook');
  vi.spyOn(auth,'authOwner').mockReturnValue('owner');
  const historyRead=vi.spyOn(lines,'read').mockResolvedValue([]);
  const query={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),gt:vi.fn().mockReturnThis(),
    lte:vi.fn().mockReturnThis(),is:vi.fn().mockReturnThis(),order:vi.fn().mockReturnThis(),
    limit:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:row})};
  const db={from:vi.fn().mockReturnValue(query),rpc:vi.fn()
    .mockResolvedValueOnce({data:{undone:41,as:44,changes:1}}).mockResolvedValueOnce({data:{undone:44,as:45,changes:1}})};
  vi.spyOn(client,'liveClient').mockReturnValue(db as unknown as ReturnType<typeof client.liveClient>);
  return {query,db,historyRead};
}
beforeEach(()=>{
  sessionStorage.clear();
  history.replaceState({},'', '/?demo=first-use&flags=lineLook');
});
afterEach(()=>{
  vi.restoreAllMocks();
  history.replaceState({},'',original);
  sessionStorage.clear();
});
it('recognises only an explicit request to take back an action',()=>{
  for(const line of undoLastLines) {
    expect(asksForUndo(line),line).toBe(true);
    expect(read(line,input).parts[0]?.action,line).toBe('undoLast');
  }
  expect(asksForUndo('note how to undo a change')).toBe(false);
});
it('selects only app writes for this owner, rejecting assistant, old, undone and future responses',async()=>{
  const {query}=live();
  for(const patch of [{source:'claude'},{source:'chatgpt'},{source:'system'},{user_id:'other'},
    {undone_by:42},{undoes:39},{created_at:'2026-12-22T10:10:00Z'},{created_at:'2026-12-24T09:10:00Z'}]) {
    query.maybeSingle.mockResolvedValueOnce({data:{...row,...patch}});
    expect(await readLastChange(now)).toBeNull();
  }
  expect(query.eq).toHaveBeenCalledWith('source','app');
  expect(query.eq).toHaveBeenCalledWith('user_id','owner');
  expect(query.is).toHaveBeenCalledWith('undone_by',null);
  expect(query.gt).toHaveBeenCalledWith('created_at','2026-12-22T10:10:00.000Z');
  expect(undoLastWords({change:null},input).title).toBe('Nothing to undo');
});
it('asks about an unknown device, repeats the exact reviewed action check and only redoes its own inverse',async()=>{
  const {db}=live();
  const change=await readLastChange(now);
  expect(change).toEqual({title:'Call home',id:41,onDevice:false,at});
  const proposal=reading(change);
  expect(mayEnter(proposal)).toBe(false);
  await expect(run(proposal.parts[0],context)).rejects.toMatchObject({why:'not-allowed'});
  expect(db.rpc).not.toHaveBeenCalled();
  const done=await run(proposal.parts[0],{...context,confirmed:true});
  expect(db.rpc).toHaveBeenCalledWith('undo_action',{p_user:'owner',p_no:41});
  expect(done.actionNo).toBe(44);
  await done.undo!();
  expect(db.rpc).toHaveBeenLastCalledWith('undo_action',{p_user:'owner',p_no:44});
});
it('requires a matching local receipt, and refuses a later write or account switch before changing anything',async()=>{
  const {query,db,historyRead}=live();
  historyRead.mockResolvedValue([{at:now.getTime(),page:'/',id:'local',text:'task call home',
    parts:[{title:'Call home',detail:'',action:'taskAdd',actionNo:41,undone:false}]}]);
  const proposal=reading(await readLastChange(now));
  expect(mayEnter(proposal)).toBe(true);
  query.maybeSingle.mockResolvedValueOnce({data:{...row,no:42}});
  await expect(run(proposal.parts[0],context)).rejects.toMatchObject({why:'changed'});
  vi.spyOn(auth,'authOwner').mockReturnValue('other');
  await expect(run(proposal.parts[0],context)).rejects.toMatchObject({why:'changed'});
  expect(db.rpc).not.toHaveBeenCalled();
});
it('does not expose a Money summary and never applies it through a locked confirmation',async()=>{
  const {query,db}=live();
  query.maybeSingle.mockResolvedValue({data:{...row,summary:'Private payment',action_changes:[{table_name:'money_entries'}]}});
  const change=await readLastChange(now);
  expect(change?.title).toBe('A change in Money');
  await expect(run(reading(change).parts[0],{...context,confirmed:true,moneyLocked:true})).rejects.toMatchObject({why:'locked'});
  expect(db.rpc).not.toHaveBeenCalled();
});
it('uses a real saved demo note across pages, then only restores it on explicit Undo',async()=>{
  const saved=await run(read('note an idea',input).parts[0],context);
  const get=()=>getQuickCaptureApi().read!(saved.id);
  expect((await get())?.body).toBe('an idea');
  const change=await readLastChange(now);
  expect(change?.onDevice).toBe(true);
  const done=await run(reading(change).parts[0],{...context,getLocation:()=>'/tasks'});
  expect(await get()).toBeNull();
  await done.undo!();
  expect((await get())?.body).toBe('an idea');
  expect(await readLastChange(new Date(now.getTime()+86_400_000))).toBeNull();
});
it('never remembers a private demo create',async()=>{
  await run(read('note private',input).parts[0],{...context,private:true});
  expect(await readLastChange(now)).toBeNull();
});
