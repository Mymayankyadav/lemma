import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {beforeEach, expect, it, vi} from 'vitest';
import type {Proposal} from '../../../src/data/types';
import type {TaskRecord} from '../../../src/data/tasks/contract';
import type {DoneCard} from '../../../src/app/line/doneCard';
import {makeTicks, writeTick} from '../../../src/features/home/line/actions';
import {dayThings} from '../../../src/features/home/line/dayThings';
import {useInboxDecisions} from '../../../src/features/proposals/v7/useInboxDecisions';
import {dayItems, morning, zone} from '../../fixtures/line/day';

const fake = vi.hoisted(() => ({updateTask:vi.fn(), approve:vi.fn(), toast:vi.fn()}));
vi.mock('../../../src/data/hooks', () => ({useApproveProposal:()=>({mutateAsync:fake.approve}),useRejectProposal:()=>({})}));
vi.mock('../../../src/ui/Toast', () => ({useToast:()=>fake.toast}));
vi.mock('../../../src/data/tasks', () => ({getTaskApi:()=>fake}));
vi.mock('../../../src/features/home/v7/todayNeedsYouActions', () => ({todayActionScope:()=>()=>true}));
beforeEach(() => { vi.resetAllMocks(); });
const day = dayThings({items:dayItems, now:Date.parse(morning), zone});
const project = day.things.find(t=>t.key === 'project')!;
const cards = day.things.find(t=>t.kind === 'cards')!;
function harness() {
  const refresh = vi.fn(), open = vi.fn(), set = vi.fn(), announce = vi.fn<(card:DoneCard) => void>();
  const tasks = [{id:project.key,status:'in_progress',version:7}] as TaskRecord[];
  return {refresh,open,set,announce,...makeTicks({refresh,open,set,read:()=>day,announce,
    write:item=>writeTick(item,{tasks,blocks:[],bills:[]})})};
}

it('sends two quick taps once and restores the actual previous status with the receipt version', async () => {
  const port = harness();
  fake.updateTask.mockResolvedValue({record:{version:8}});
  await Promise.all([port.tick(project),port.tick(project)]);
  expect(fake.updateTask).toHaveBeenCalledTimes(1);
  expect(fake.updateTask).toHaveBeenCalledWith('project',7,{status:'completed'});
  const card = port.announce.mock.calls[0][0];
  expect(card.detail).toBe('5 of 13 today');
  card.onUndo!();
  await vi.waitFor(()=>expect(port.set).toHaveBeenLastCalledWith(project,false));
  expect(fake.updateTask).toHaveBeenCalledWith('project',8,{status:'in_progress'});
  await port.tick(project);
  expect(fake.updateTask).toHaveBeenCalledTimes(3);
});

it('refreshes after a version conflict and routes review taps without writing', async () => {
  const port = harness();
  fake.updateTask.mockRejectedValue(Error('conflict'));
  await port.tick(project);
  expect(port.refresh).toHaveBeenCalledOnce();
  expect(port.announce).toHaveBeenCalledWith(expect.objectContaining({title:'This changed on another device.'}));
  await port.tick(cards);
  expect(port.open).toHaveBeenCalledWith('/review?start=1');
  expect(fake.updateTask).toHaveBeenCalledOnce();
});

it('returns five held cards on Undo and sends the next five decisions exactly once on dismissal', async () => {
  const onUndo = vi.fn(), onSettled = vi.fn(), announce = vi.fn((_card:DoneCard) => () => {});
  let current!: ReturnType<typeof useInboxDecisions>;
  function Inbox() { current = useInboxDecisions({onUndo,onSettled},announce); return null; }
  const root = createRoot(document.createElement('div'));
  act(()=>root.render(<Inbox/>));
  const items = Array.from({length:5}, (_,index)=>({id:String(index)} as Proposal));
  act(()=>{current.decide(items,'approve'); current.decide(items,'approve');});
  expect(current.held.size).toBe(5);
  const cards = announce.mock.calls;
  act(()=>{cards[0][0].onUndo!(); cards[0][0].onGone!();});
  expect(current.held.size).toBe(0);
  expect(fake.approve).not.toHaveBeenCalled();
  act(()=>current.decide(items,'approve'));
  await act(async()=>{cards[1][0].onGone!(); cards[1][0].onGone!();});
  expect(fake.approve).toHaveBeenCalledTimes(5);
  expect(onSettled).toHaveBeenCalledOnce();
  expect(fake.toast).not.toHaveBeenCalled();
  act(()=>root.unmount());
});
