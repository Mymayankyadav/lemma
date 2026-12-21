import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {actions, canOpenOnEnter, createActionRequest, isActionId, matchAction, readResult} from '../../../src/features/search/actionRegistry';
import type {ProjectDetail, ProjectSummary} from '../../../src/data/types';

const session = 'owner-A:1';
const options = {session, scope:'all'} as const;
const subject = {id:'math', name:'Mathematics', glyph:'∑', hue:'lime', position:1} as const;
const path = {id:'a', slug:'a path', title:'Topology', subject, status:'active', current:{title:'Open sets', code:'cp 1'}} as ProjectSummary;
const checkpoint = {id:'b', code:'cp 1', title:'Open sets', ui:'now', position:0};
const detail = {project:{...path, subjectId:'math'}, checkpoints:[checkpoint]} as unknown as ProjectDetail;
function request(raw:string, paths=[path], defaultMinutes?:number, read=vi.fn(async () => detail)) {
  const state = {...options, revision:1};
  const intent = matchAction(raw, options)!;
  const registry = createActionRequest(intent, {...state, current:()=>state}, {paths,defaultMinutes,read,attachmentRefs:['local-selection']});
  return {registry,state,read};
}
beforeEach(()=>history.replaceState(null,'','/?flags=universalSearch,actionBar'));
afterEach(()=>{history.replaceState(null,'','/');vi.restoreAllMocks();vi.useRealTimers();vi.unstubAllGlobals();});

describe('OS-L85 local action vocabulary',()=>{
  it.each(['focus for 25 minutes on topology', 'start 25 min timer and let’s study topology', "start 25 min timer and let's study topology"])('orders both effects for %s',async raw=>{
    const {registry}=request(raw);
    const result=await registry.resolve();
    expect(result).toMatchObject({kind:'Preview',schemaVersion:1,effectSummary:'local write',orderedActions:[{id:'startFocus',minutes:25},{id:'openCheckpoint'}]});
    if (result?.kind !== 'Preview') throw Error('missing preview');
    const ref=result.orderedActions[0].candidateRef;
    expect(result.orderedActions[1].candidateRef).toBe(ref);
    expect(await registry.activate('openCheckpoint',ref)).toMatchObject({to:'/p/a%20path/cp/cp%201'});
    expect(await registry.activate('openPath',ref)).toMatchObject({to:'/p/a%20path'});
    expect(JSON.stringify(result)).not.toContain('a path');
    expect(readResult(JSON.parse(JSON.stringify(result)),result)).toEqual(result);
    expect(readResult({...result,kind:'Future'},result)).toMatchObject({kind:'Unavailable',reasonCode:'unknown_kind'});
    expect(readResult({...result,url:'https://example.org'},result)).toMatchObject({kind:'Unavailable',reasonCode:'not_supported'});
  });
  it('uses the owner default and never guesses one',async()=>{
    expect(await request('focus on topology',[path],43).registry.resolve()).toMatchObject({orderedActions:[{minutes:43},{}]});
    expect(await request('focus on topology').registry.resolve()).toMatchObject({kind:'Unavailable'});
  });
  it.each([0,481,1.5,-1])('rejects %i minutes before lookup',async minutes=>{
    const {registry,read}=request('focus for '+minutes+' min on topology');
    expect(await registry.resolve()).toMatchObject({reasonCode:'out_of_range',prompt:'Timers run from 1 to 480 minutes.'});
    expect(read).not.toHaveBeenCalled();
  });
  it('prefers a path name over another path’s checkpoint and rejects stale slugs',async()=>{
    const {registry,read}=request('Open Topology',[{...path,id:'other',title:'Calculus',current:{...path.current!,title:'Topology'}},path]);
    const result=await registry.resolve();
    if (result?.kind !== 'Navigate') throw Error('missing target');
    expect(read).toHaveBeenCalledWith('a path');
    read.mockResolvedValue({...detail,project:{...detail.project,slug:'renamed'}});
    expect(await registry.activate('openPath',result.candidateRef)).toBeNull();
  });
  it('requires a choice for a tie, never resolving an invented or cross-request token',async()=>{
    const {registry,read}=request('Topology',[path,{...path,id:'other',slug:'different',subject:{...subject,name:'Statistics'}}]);
    const result=await registry.resolve();
    if (result?.kind !== 'Clarify') throw Error('missing choice');
    expect(result.prompt).toBe('Which one?');
    expect(result.authorizedChoices[1].subtitle).toContain('Statistics');
    expect(await registry.resolve('https://example.org')).toMatchObject({kind:'Unavailable'});
    expect(read).not.toHaveBeenCalled();
    const ref=result.authorizedChoices[0].candidateRef;
    expect(await registry.resolve(ref)).toMatchObject({kind:'Navigate'});
    expect(await request('Topology').registry.resolve(ref)).toMatchObject({reasonCode:'stale_target'});
    expect(await registry.activate('startFocus',ref)).toBeNull();
    for (const invalid of ['__proto__','constructor','openUrl','pay']) {
      expect(isActionId(invalid)).toBe(false);
      expect(await registry.activate(invalid,ref)).toBeNull();
    }
  });
  it('invalidates tokens across revisions, owner changes during reads and expiry', async()=>{
    const {registry,state}=request('Topology');
    const resolving=registry.resolve();
    Object.assign(state,{session:'owner-B:1'});
    expect(await resolving).toMatchObject({reasonCode:'stale_target'});
    const next=request('Topology');
    const result=await next.registry.resolve();
    if (result?.kind !== 'Navigate') throw Error('missing target');
    next.state.revision++;
    expect(await next.registry.activate('openPath',result.candidateRef)).toBeNull();
    vi.useFakeTimers();
    const expired=request('Topology');
    vi.advanceTimersByTime(301_000);
    expect(await expired.registry.resolve()).toMatchObject({reasonCode:'stale_target'});
  });
  it('preserves the old precedence and never networks for Money, scopes or slash commands',()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    for (const text of ['@money open topology','spent ₹450 today','@study topology','1+2','example.org','/task hi','/timer 25','/note line','/review','/settings','/read','/log 2','/research earth']) {
      expect(matchAction(text,options),text).toBeNull();
    }
    expect(matchAction('Topology',{...options,scope:'money'})).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('does not execute capture or other writes on Enter',async()=>{
    const {registry,read}=request('note first\nsecond');
    expect(await registry.resolve()).toMatchObject({kind:'CaptureDraft',captureKind:'note',editableText:'first\nsecond',attachmentRefs:['local-selection']});
    expect(read).not.toHaveBeenCalled();
    for(const [id,definition] of Object.entries(actions)) expect(canOpenOnEnter(id)).toBe(definition.effect==='none');
    expect(canOpenOnEnter('unknown')).toBe(false);
  });
  it('needs both switches, including at activation',async()=>{
    const {registry}=request('Topology');
    for(const flags of ['actionBar','universalSearch','']) {
      history.replaceState(null,'','/?flags='+flags);
      expect(matchAction('open topology',options)).toBeNull();
      expect(await registry.resolve()).toMatchObject({reasonCode:'stale_target'});
    }
  });
});
