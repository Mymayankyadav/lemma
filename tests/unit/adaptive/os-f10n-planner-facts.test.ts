import {describe,expect,it,vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts',()=>({createClient:()=>({}),McpServer:class{},createMcpHandler:()=>({}),z:{}}));
import {assemble} from '../../../supabase/functions/_shared/adaptive/facts';
import {assembleAtlas} from '../../../supabase/functions/_shared/adaptive/atlas';
import {queueUnavailableReason,renderQueue} from '../../../supabase/functions/_shared/adaptive/queue';
import {renderFeasibility,flagLines} from '../../../supabase/functions/mcp/adaptive';
import {rowsFor} from './rows';

const now=new Date('2026-11-21T06:00:00Z');
// The Owner lets a last study day extend past the deadline (facts.test, up to the 22nd).
const after=new Date('2026-11-23T06:00:00Z');
const fixture=()=>rowsFor([
 {slug:'expired',cps:2,done:0,target:'2026-11-20',lastStudy:'2026-11-22',tiers:'allcore'},
 {slug:'open',cps:2,done:0,target:'2026-11-30',lastStudy:'2026-11-30',tiers:'allcore'},
],{capacity:{weekday_minutes:65}});
describe('OS-F10N planner facts from synthetic rows',()=>{
 it('a later last study day keeps the path planned until that day',()=>{
  const p=assemble(fixture(),now).projects['proj-expired'];
  expect(p.mode).not.toBe('post_deadline');
  expect(p.block).toContain('last_study=2026-11-22 study_days_left=2');
 });
 it('a passed deadline has no shortfall, no pruning, and no deadline work once the later last study day has passed',()=>{
  const rows=fixture(),s=assemble(rows,after),p=s.projects['proj-expired'];
  expect(p.mode).toBe('post_deadline');
  expect(p.feasibility).toBeNull();
  expect(s.prune.slack[p.id]).toBeUndefined();
  expect(s.prune.actions.some(a=>a.project_id===p.id)).toBe(false);
  expect(s.prune.atRisk.some(a=>a.project_id===p.id)).toBe(false);
  expect(renderFeasibility(s,'expired')).toContain('deadline passed (was 2026-11-20)');
  expect(flagLines(s,'expired').join(' ')).not.toContain('infeasible by');
  expect(p.block).toContain('last_study=2026-11-22 study_days_left=0');
  expect(s.queue.items.some(a=>a.ref.includes('expired/'))).toBe(false);
  expect(s.queue.items.some(a=>a.type==='step'||a.type==='cp')).toBe(true);
  const atlas=assembleAtlas(rows,after);
  expect(atlas.fits[p.id]).toBeUndefined();expect(atlas.pathTimes?.[p.id].time.deadlineDate).toBe('2026-11-20');
  expect(atlas.fits['proj-open']).toBeDefined();
  expect(atlas.queue.items.some(a=>a.project_id===p.id)).toBe(false);
  expect(atlas.allocation.some(a=>a.id===p.id)).toBe(false);
  rows.projects[0].status='archived';const archived=assembleAtlas(rows,after);expect(archived.pathTimes?.[p.id]).toBeUndefined();
 });
 it('explains positive capacity with zero queue availability, including when today is fully used',()=>{
  const rows=fixture();rows.projects[0].last_study_on='2026-11-20';rows.projects[1].target_date='2026-11-20';rows.projects[1].last_study_on='2026-11-20';
  const s=assemble(rows,now);
  expect(s.capacityToday.minutes).toBe(65);expect(s.usedToday).toBe(0);
  expect(s.queue.minutes.available).toBe(0);
  expect(queueUnavailableReason(s.queue)).toBe('every path is past its last study day or deadline');
  expect(renderQueue(s.queue)).toContain('0m: every path');
  const active=fixture();active.intervals=[{kind:'focus',started_at:'2026-11-21T04:00:00Z',ended_at:'2026-11-21T05:05:00Z'}];
  const used=assemble(active,now);expect(used.usedToday).toBe(65);
  expect(used.queue.minutes.available).toBe(0);
  expect(queueUnavailableReason(used.queue)).toContain('already been used');
 });
 it('equal default inputs give equal path-specific estimates; changing only one input changes only that estimate',()=>{
  const rows=fixture();rows.projects[0].target_date='2026-11-30';rows.projects[0].last_study_on='2026-11-30';
  rows.cpConcepts=[];rows.checkpoints.forEach(c=>Object.assign(c,{kind:'learn',estimate_minutes:null}));
  const a=assembleAtlas(rows,now),p=a.fits['proj-expired'],q=a.fits['proj-open'];
  expect(p.required).toBe(q.required);expect(p.defaultEstimates).toBe(2);expect(p.durationObservations).toBe(0);
  rows.checkpoints.find(c=>c.project_id==='proj-expired')!.estimate_minutes=120;
  const b=assembleAtlas(rows,now);
  expect(b.fits['proj-expired'].required).toBeGreaterThan(p.required);
  expect(b.fits['proj-expired'].defaultEstimates).toBe(1);
  expect(b.fits['proj-open'].required).toBe(q.required);
 });
});
