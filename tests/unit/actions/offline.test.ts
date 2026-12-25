import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {run} from '../../../src/actions/run';
import {needsConnection,sendLine,waitForLine} from '../../../src/actions/offline';
import * as queue from '../../../src/data/outbox';
import {getThoughtApi} from '../../../src/data/parked-thoughts';
import {getQuickCaptureApi} from '../../../src/data/quick-captures';
import {getTaskApi} from '../../../src/data/tasks';
import {getStudyApi} from '../../../src/data/study';
import {known} from './lines';

const at=Date.parse('2026-12-23T04:11:00Z');
const input={clock:at,zone:'Asia/Kolkata',source:'typed',page:'/',known:{...known,timer:null}} as const;
const current=()=>true;
const site=(line:string)=>({line,page:'/',at,zone:input.zone,current,moneyLocked:()=>false,navigate:vi.fn()});
const job=(text:string):queue.LineWaiting=>({owner:queue.outboxOwner()!,kind:'line',operationId:crypto.randomUUID(),
  at,zone:input.zone,page:'/',part:read(text,input).parts[0],text});
beforeEach(()=>{
  history.replaceState({},'','/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook');
  sessionStorage.clear();
});
afterEach(()=>{vi.restoreAllMocks();sessionStorage.clear();history.replaceState({},'','/');});

it('executes a waiting reading only on replay, with the same operation ID and a removable receipt',async()=>{
  const line=job('note buy paper');
  const enqueue=vi.spyOn(queue,'enqueueWaiting').mockResolvedValue();
  const discard=vi.spyOn(queue,'discardWaiting').mockResolvedValue();
  const save=vi.spyOn(getQuickCaptureApi(),'save');
  const result=await run(line.part,{getLocation:()=>line.page,navigate:vi.fn(),zone:input.zone,online:false,
    operationId:line.operationId,queue:waitForLine(site(line.text))});
  expect(enqueue).toHaveBeenCalledExactlyOnceWith(line);
  expect(save).not.toHaveBeenCalled();
  expect(result.title).toBe('Waiting to go out');
  await result.undo!();
  expect(discard).toHaveBeenCalledExactlyOnceWith(line.owner,line.operationId,true);
  const next=job('note ask for a book');
  await sendLine(next,current);
  expect(save).toHaveBeenCalledExactlyOnceWith({id:next.operationId,body:'ask for a book',files:[]});
});
it('a parked thought uses its original focus reference and durable operation ID across lost replies',async()=>{
  const line=job('park this: a question about the reading');
  if(line.part.action!=='thought') throw Error('Thought expected');
  line.studyEntryId='older-entry';
  const active=vi.spyOn(getStudyApi(),'activeStudyEntry');
  const api=getThoughtApi(),save=vi.spyOn(api,'createThought');
  await sendLine(structuredClone(line),current);
  await sendLine(structuredClone(line),current);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledWith({operationId:line.operationId,studyEntryId:line.studyEntryId,text:line.part.values.text});
  expect(active).not.toHaveBeenCalled();
  expect((await api.listThoughts()).items.filter(item=>item.id===line.operationId)).toHaveLength(1);
  await expect(api.createThought({operationId:line.operationId,text:'Changed'})).rejects.toMatchObject({code:'conflict'});
  await expect(api.createThought({operationId:'wrong',text:'Changed'})).rejects.toMatchObject({code:'invalid'});
});
it('does not move the time studied to the later replay time',async()=>{
  const line=job('studied 40 min');
  const save=vi.spyOn(getStudyApi(),'createManualStudyEntry');
  await sendLine(line,current);
  expect(save).toHaveBeenCalledWith(expect.objectContaining({operationId:line.operationId,intervals:[{
    kind:'focus',start:new Date(at-40*60_000).toISOString(),end:new Date(at).toISOString()}]}));
});
it('keeps the task create receipt ID and checks current versions before a task move or tick',async()=>{
  const api=getTaskApi();
  const create=vi.spyOn(api,'createTask'),update=vi.spyOn(api,'updateTask');
  const added=job('task buy a notebook');
  await sendLine(added,current);
  expect(create).toHaveBeenCalledWith(expect.objectContaining({operationId:added.operationId}));
  const before=(await create.mock.results[0].value).record;
  const moved=job('move Problem set 6 to tomorrow');
  if (moved.part.action!=='taskMove') throw Error('Move expected');
  moved.part.values.task=before;
  await sendLine(structuredClone(moved),current);
  expect(update).toHaveBeenCalledWith(before.id,before.version,{due:{kind:'date',date:'2026-12-24'}},{operationId:moved.operationId});
  await sendLine(structuredClone(moved),current);
  expect(update).toHaveBeenCalledOnce();
  const completed=job('Problem set 6 done');
  if (completed.part.action!=='taskDone') throw Error('Tick expected');
  completed.part.values.task=before;
  expect(await sendLine(structuredClone(completed),current)).toMatchObject({status:'conflict'});
  expect(update).toHaveBeenCalledOnce();
  completed.part.values.task={id:before.id,version:before.version+1,title:before.title};
  await sendLine(structuredClone(completed),current);
  expect(update).toHaveBeenLastCalledWith(before.id,before.version+1,{status:'completed'},{operationId:completed.operationId});
  await sendLine(structuredClone(completed),current);
  expect(update).toHaveBeenCalledTimes(2);
});
it('never executes unapproved actions while draining and stops before writes on owner changes',async()=>{
  const line=job('note secret');
  const save=vi.spyOn(getQuickCaptureApi(),'save');
  await expect(sendLine(line,()=>false)).rejects.toMatchObject({why:'changed'});
  await expect(sendLine({...line,owner:'other'},current)).rejects.toMatchObject({why:'changed'});
  expect(await sendLine(job('25 min'),current)).toMatchObject({status:'conflict'});
  expect(save).not.toHaveBeenCalled();
  expect(needsConnection(job('example.test').part)).toBe(true);
  expect(needsConnection(job('note new').part)).toBe(false);
});

for(const [text,kind,amountMinor] of [['arjun owes 400','receivable',40000],['i owe meera 150','payable',-15000]] as const)
  it('stages a signed '+kind+' entry only in the protected Money queue',async()=>{
    const money=await import('../../../src/features/money/pendingMoneyChanges');
    const {canQueueMoneyCommand}=await import('../../../src/data/money/outbox');
    const account={id:crypto.randomUUID(),kind,label:kind==='receivable'?'Owed to me':'I owe',version:3};
    const part=read(text,{...input,known:{...input.known,accounts:[account]}}).parts[0];
    expect(part.action).toBe('owes');
    expect(needsConnection(part)).toBe(false);
    const operationId=crypto.randomUUID(),deadline=Date.now()+5000;
    const line=vi.spyOn(queue,'enqueueWaiting').mockResolvedValue();
    const stage=vi.spyOn(money,'stageMoneyChange').mockImplementation(async value=>({
      ...value,id:operationId,scope:'owner',deadline,status:'waiting',
    }));
    const cancel=vi.spyOn(money,'cancelPendingMoneyChange').mockResolvedValue(true);
    const receipt=await run(part,{getLocation:()=>input.page,navigate:vi.fn(),zone:input.zone,online:false,
      moneyLocked:false,private:true,operationId,queue:waitForLine(site(text))});
    expect(stage).toHaveBeenCalledOnce();
    const request=stage.mock.calls[0][0];
    expect(request).toMatchObject({delivery:'outbox',kind:'capture'});
    expect(request.commands).toHaveLength(1);
    expect(request.commands[0]).toMatchObject({operationId,resource:'money_entries',operation:'create_manual',
      patch:{amountMinor,accountId:account.id}});
    expect(canQueueMoneyCommand(request.commands[0])).toBe(true);
    expect(receipt.undoUntil).toBe(deadline);
    await receipt.undo!();
    expect(cancel).toHaveBeenCalledExactlyOnceWith(operationId);
    expect(line).not.toHaveBeenCalled();
  });

it('leaves first-account creation for a connection and never stages a reported balance',async()=>{
  const money=await import('../../../src/features/money/pendingMoneyChanges');
  const stage=vi.spyOn(money,'stageMoneyChange');
  const enqueue=vi.spyOn(queue,'enqueueWaiting');
  for(const text of ['arjun owes 400','cash has 800']) {
    const {part}=job(text);
    expect(needsConnection(part)).toBe(true);
    await expect(run(part,{getLocation:()=>input.page,navigate:vi.fn(),zone:input.zone,online:false,
      moneyLocked:false,confirmed:true,private:true,queue:waitForLine(site(text))})).rejects.toMatchObject({why:'offline'});
  }
  expect(stage).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
});

it('never charges an expense as a fallback for an incomplete debt or balance report',()=>{
  for(const text of ['arjun owes 400 for tickets','i owe meera 150 cash','cash has 500 remaining','arjun se ₹400 lene']) {
    expect(read(text,input).parts.map(part=>part.action)).not.toContain('spend');
  }
});
