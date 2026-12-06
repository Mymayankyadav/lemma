import {describe,expect,it,vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts',()=>({createClient:()=>({}),McpServer:class{},createMcpHandler:()=>({}),z:{}}));
import {registeredResources} from '../../../supabase/functions/mcp/tools/registry';
import {prepareSettingsEdit} from '../../../supabase/functions/mcp/tools/settings-edit';
import {validateProjectEditPatch} from '../../../supabase/functions/mcp/tools/learning-edit';
import {endSession,saveProgress,startSession} from '../../../supabase/functions/mcp/tools/write';
import {setPrompt} from '../../../supabase/functions/mcp/tools/control';
import {studyRules} from '../../../supabase/functions/mcp/rules';
import {fakeContext,OWNER} from './fakedb';

const row=(flags:any={})=>({user_id:OWNER,version:1,flags,time_zone:'Asia/Calcutta',rollover_hour:4,connector_last_client:'claude',master_prompt:null});
const proj={id:'p1',slug:'topo',title:'Topology',status:'active',next_session_number:3,system:false,prompt:'',style:'socratic'};
const cpRow={id:'c1',project_id:'p1',code:'CP1',position:1,status:'in_progress',steps:['a','b'],current_step:1};
const sessionRow=(over:any={})=>({id:'s1',project_id:'p1',number:2,state:'open',checkpoint_id:'c1',started_at:'2026-11-17T04:00:00Z',last_activity_at:'2026-11-17T04:30:00Z',style:'socratic',...over});
const ctxWith=(flags:any,extra:any={})=>{const c=fakeContext({settings:[row(flags)],projects:[proj],checkpoints:[cpRow],sessions:[sessionRow()],proposals:[],...extra});return {...c,batch:[] as any[]}};

describe('resources listing (spec §2.8)',()=>{
  const db=(rows:any[])=>({from:()=>({select:()=>({eq:()=>({order:()=>({limit:()=>Promise.resolve({data:rows,error:null})})})})})});
  const good={resource:'tasks',mcp_ok:true,schema:{operations:['create'],fields:['title']}};
  it('lists every good resource and names the bad one, instead of failing the whole listing',async()=>{
    const out=JSON.parse(await registeredResources({userId:OWNER,db:db([good,{resource:'broken',mcp_ok:true,schema:{operations:['create'],fields:['a;b']}}]) } as any));
    expect(out.resources.map((r:any)=>r.resource)).toEqual(['tasks']);
    expect(out.skipped).toEqual([{resource:'broken',reason:'Malformed registered resource field or operation'}]);
  });
  it('lists camelCase fields (incident #1402) and has no "skipped" key when all rows are valid',async()=>{
    const out=JSON.parse(await registeredResources({userId:OWNER,db:db([{resource:'review_corrections',mcp_ok:true,schema:{operations:['correct'],fields:['reviewedAt','hintLevel']}},good])} as any));
    expect(out.resources).toHaveLength(2);expect(out).not.toHaveProperty('skipped');
  });
});
describe('settings: flags and capacity',()=>{
  const base=row();
  it('accepts known flags and a capacity week; refuses unknown flags and malformed weeks',()=>{
    expect(prepareSettingsEdit(base,{flags:{recheck_v2:true,time_block:true}}).flags).toEqual({recheck_v2:true,time_block:true});
    expect((prepareSettingsEdit(base,{capacity:{weekday_minutes:[240,240,240,240,240,120,120],review_share:0.25}}).capacity as any).weekday_minutes).toHaveLength(7);
    expect((prepareSettingsEdit(base,{capacity:{weekday_minutes:180}}).capacity as any).weekday_minutes).toBe(180);
    expect(()=>prepareSettingsEdit(base,{flags:{telepathy:true}})).toThrow(/not a known setting/);
    expect(()=>prepareSettingsEdit(base,{flags:{recheck_v2:'yes'}})).toThrow();
    expect(()=>prepareSettingsEdit(base,{capacity:{weekday_minutes:[1,2,3]}})).toThrow(/seven/);
    expect(()=>prepareSettingsEdit(base,{capacity:{weekday_minutes:2000}})).toThrow();
    expect(()=>prepareSettingsEdit(base,{capacity:{review_share:0.9}})).toThrow(/0.1 and 0.5/);
  });
  it('flags merge, so turning one on never switches the others off',()=>{
    const r=prepareSettingsEdit({...base,flags:{time_block:true}},{flags:{recheck_v2:true}});
    expect(r.flags).toEqual({time_block:true,recheck_v2:true});
  });
});
describe('project time facts',()=>{
  it('validates deadline_at, last_study_on, share_weight and booleans',()=>{
    expect(()=>validateProjectEditPatch({deadline_at:'2026-11-22T09:00:00+05:30',last_study_on:'2026-11-22',share_weight:2,time_confirmed:true,auto_prune_standard:false})).not.toThrow();
    expect(()=>validateProjectEditPatch({deadline_at:'2026-11-22'})).toThrow(/time zone/);
    expect(()=>validateProjectEditPatch({last_study_on:'22 Nov'})).toThrow(/YYYY-MM-DD/);
    expect(()=>validateProjectEditPatch({share_weight:0})).toThrow(/positive/);
    expect(()=>validateProjectEditPatch({time_confirmed:'yes'})).toThrow(/boolean/);
    expect(()=>validateProjectEditPatch({deadline_at:null,last_study_on:null,share_weight:null})).not.toThrow();
  });
});
describe('end_session and save_progress',()=>{
  const end={project:'topo',session:'S2',summary:'Covered continuity.',goal_met:'yes',recheck_prompt:'Recheck CP1: continuity'};
  it('flag off: the generic recheck prompt is still written (legacy)',async()=>{
    const c=ctxWith({});await endSession(c,end);
    expect(c.batch.some(op=>op.table==='checkpoints'&&op.values.recheck_prompt)).toBe(true);
  });
  it('recheck_v2: the generic prompt is ignored, so nothing can create a checkpoint recheck',async()=>{
    const c=ctxWith({recheck_v2:true});await endSession(c,end);
    expect(c.batch.some(op=>op.table==='checkpoints')).toBe(false);
    expect(c.batch.find(op=>op.table==='sessions').values.state).toBe('ended');
  });
  it('summary dates and pace are linted (I2) with a short notice naming the field',async()=>{
    const c=ctxWith({});await endSession(c,{...end,recheck_prompt:undefined,summary:'About 30 days behind plan; finish by 10 Nov.'});
    expect(c.notices?.[0]).toMatch(/^LINT summary has /);expect(c.notices?.[0]).toContain('(I2)');
  });
  it('set_prompt lints the text it saves, and still saves it (a warning, never a block)',async()=>{
    const c=ctxWith({});const out=await setPrompt(c,{scope:'all',text:'Track pace vs the 10-day plan (10-19 Nov 2026, ~4 h/day)',mode:'replace'});
    expect(out).toMatch(/^saved for all chats/);expect(c.notices?.[0]).toMatch(/^LINT master_prompt/);
    const clean=ctxWith({});await setPrompt(clean,{scope:'all',text:'Prove everything.',mode:'replace'});expect(clean.notices??[]).toEqual([]);
  });
  it('save_progress passes the evidence tags through to the transactional RPC untouched',async()=>{
    const c=ctxWith({recheck_v2:true});
    await saveProgress(c,{project:'topo',session:'S2',events:[{kind:'attempt',text:'x',outcome:'failed',concept:'compactness',level:'understand',recall:true}],
      diagnostics:[{kind:'pace',topic:'Pace',evidence:'about 30 days behind plan'}]});
    const rpc=c.batch.find(op=>op.op==='rpc');expect(rpc.args.p_payload.events[0]).toMatchObject({concept:'compactness',level:'understand',recall:true});
    expect(c.notices?.[0]).toMatch(/^LINT diagnostic/);
  });
  it.each([
    'Is zero in %s?',
    'Is the point 0 in %s?',
    'Does zero belong to %s?',
    'Is zero included in %s?',
    'In %s, is zero included?',
    'Find all integers in %s.',
    'List all the integers in %s.',
    'Count all integers in %s.',
    'Find all nonnegative integers in %s.',
    'Which integers in %s are even?',
    'Is zero in (2,3) ∪ %s?',
    String.raw`Is $0\in(0,1)\cap%s$?`,
    String.raw`Is $0\in(2,3)\setminus%s$?`,
    'In ℝ, is %s ∩ [1,2] empty?',
    'Find %s ∩ [1,2].',
    'Given the list of intervals, find %s ∩ [1,2].',
    'Draw two coordinate lists. In ℝ, is %s ∩ [1,2] empty?',
    'Find %s ∩ [1,2]. Sort the other results as lists.',
    'Does %s intersect the interval [1,2]?',
    'Is zero in ((2,3) ∪ (0,1)) ∪ %s?',
    'Is zero in 2%s?',
    String.raw`Is $0\text{ in the interval }%s$?`,
    String.raw`Is zero in $\frac{1}{2}%s$?`,
    String.raw`Is zero in $\frac{\sqrt{2}}{2}%s$?`,
    String.raw`Is zero in $\sqrt{2}%s$?`,
    String.raw`Is zero in $2^{3}%s$?`,
    'Is 0 ∈ t%s?',
    'Given the matrix A of sets, is 0 ∈ t%s?',
    'Is zero in ${2}%s$?',
    String.raw`Is zero in $2\pi%s$?`,
    'Is zero in 2π%s?',
    'Evaluate $s%s$ for $s=2$.',
    'Is %s an open interval?',
    'Write %s in inequality notation.',
    'Write %s as an inequality.',
    'Express %s as a compound inequality.',
    'Is %s closed in ℝ?',
    'Why is $%s$ connected?',
    'Why is %s connected in the usual topology?',
    'Cover %s with the intervals (−1, ¾) and (¼, 2).',
    'Cover [0, 1] with the intervals (−1, ¾) and %s.',
  ])('save_progress separates all four interval forms in %s',async(prompt)=>{
    const c=ctxWith({items:true,recheck_v2:true});
    const intervals=['[0,1]','(0,1)','[0,1)','(0,1]'];
    const events=intervals.map(interval=>({kind:'attempt',text:'Answered',outcome:'demonstrated',item:prompt.replace('%s',interval)}));

    await saveProgress(c,{project:'topo',session:'S2',events});

    const request=c.batch.find(op=>op.op==='rpc'&&op.fn==='save_progress');
    const fingerprints=request.args.p_payload.events.map((event:{fp:string})=>event.fp);
    expect(fingerprints).toEqual(intervals.map(()=>expect.any(String)));
    expect(new Set(fingerprints).size).toBe(intervals.length);
  });
  it.each([
    {endpoint:'positive infinity',legacy:'u-cjh48t'},
    {endpoint:'square root of two',legacy:'v-16yymcs'},
    {endpoint:'one half',legacy:'l-1bmsnvp'},
  ])('save_progress separates membership with the written endpoint $endpoint',async({endpoint,legacy})=>{
    const c=ctxWith({items:true,recheck_v2:true});
    const closedPrompt='Is zero in [0, '+endpoint+')?';
    const openPrompt='Is zero in (0, '+endpoint+')?';
    const events=[
      {kind:'attempt',text:'Yes',outcome:'demonstrated',item:closedPrompt},
      {kind:'attempt',text:'No',outcome:'demonstrated',item:openPrompt},
    ];

    await saveProgress(c,{project:'topo',session:'S2',events});

    const request=c.batch.find(op=>op.op==='rpc'&&op.fn==='save_progress');
    const [closed,open]=request.args.p_payload.events.map((event:{fp:string})=>event.fp);
    expect(closed).toMatch(new RegExp('^v2-'+legacy+'-[a-z0-9]+-[a-z0-9]+$'));
    expect(open).toBe(legacy);
    expect(closed).not.toBe(open);
  });
  it('save_progress keeps interval keys across quote and code formatting',async()=>{
    const c=ctxWith({items:true,recheck_v2:true});
    const prompts=[
      'Is zero in [0,1]?',
      'Is zero in: "[0,1]"?',
      'Is zero in `[0,1]`?',
      'Is zero in (0,1)?',
      'Is zero in: "(0,1)"?',
      'Is zero in `(0,1)`?',
    ];
    const events=prompts.map(item=>({kind:'attempt',text:'Answered',outcome:'demonstrated',item}));

    await saveProgress(c,{project:'topo',session:'S2',events});

    const request=c.batch.find(op=>op.op==='rpc'&&op.fn==='save_progress');
    const fingerprints=request.args.p_payload.events.map((event:{fp:string})=>event.fp);
    const [closed,,,open]=fingerprints;
    expect(fingerprints).toEqual([closed,closed,closed,open,open,open]);
    expect(closed).not.toBe(open);
  });
  it('save_progress keeps interval identities across parentheses grouping a union',async()=>{
    const c=ctxWith({items:true,recheck_v2:true});
    const prompts=[
      'Is zero in (2,3) ∪ [0,1]?',
      'Is zero in ((2,3) ∪ [0,1])?',
      'Is zero in (2,3) ∪ ([0,1])?',
      'Is zero in (2,3) ∪ (0,1)?',
      'Is zero in ((2,3) ∪ (0,1))?',
      'Is zero in (2,3) ∪ ((0,1))?',
    ];
    const events=prompts.map(item=>({kind:'attempt',text:'Answered',outcome:'demonstrated',item}));

    await saveProgress(c,{project:'topo',session:'S2',events});

    const request=c.batch.find(op=>op.op==='rpc'&&op.fn==='save_progress');
    const fingerprints=request.args.p_payload.events.map((event:{fp:string})=>event.fp);
    const [closed,,,open]=fingerprints;
    expect(fingerprints).toEqual([closed,closed,closed,open,open,open]);
    expect(closed).not.toBe(open);
  });
  it.each([
    {kind:'function spacing', legacy:'l-1mfpnn6', prompts:['Evaluate distance(x,y).','Evaluate distance (x,y).']},
    {kind:'vector notation', legacy:'10-1ojqslv', prompts:['Find the magnitude of the vector [3,4].','Find the magnitude of the vector (3,4).']},
    {kind:'matrix indexing', legacy:'n-15k56hn', prompts:['Find the value in $A[0,1]$.','Find the value in ${A}[0,1]$.','Find the value in $A [0,1]$.']},
    {kind:'point notation', legacy:'i-1qy465a', prompts:['Plot the point [3,4].','Plot the point (3,4).']},
    {kind:'prose in brackets', legacy:'y-58akbx', prompts:['What is in [chapter one, example two]?','What is in (chapter one, example two)?']},
    {kind:'graph vertex connectivity', legacy:'15-192pwfl', prompts:['Is [3,4] connected to [1,2] in the grid graph?','Is (3,4) connected to [1,2] in the grid graph?']},
    {kind:'direct graph connection', legacy:'1e-8hlxz1', prompts:['Is [3,4] connected directly to [1,2] in the grid graph?','Is (3,4) connected directly to [1,2] in the grid graph?']},
    {kind:'vertex membership in a connected graph', legacy:'y-1iierdj', prompts:['Is [3,4] connected in the grid graph?','Is (3,4) connected in the grid graph?']},
    {kind:'graph edge connectivity', legacy:'1m-1sb9xls', prompts:['Prove [3,4] is connected by an edge to [1,2] in the grid graph.','Prove (3,4) is connected by an edge to [1,2] in the grid graph.']},
    {kind:'a compact vector representation', legacy:'1p-gf86f5', prompts:['Is [3,4] a compact representation of the vector from the origin?','Is (3,4) a compact representation of the vector from the origin?']},
    {kind:'containment as a coordinate', legacy:'16-yjnxte', prompts:['Does [3,4] contain 3 as its first coordinate?','Does (3,4) contain 3 as its first coordinate?']},
    {kind:'fronted coordinate inclusion', legacy:'18-crll7q', prompts:['In [3,4], is 3 included as its first coordinate?','In (3,4), is 3 included as its first coordinate?']},
    {kind:'intersection of declared coordinate lists', legacy:'15-2p6c4v', prompts:['Given two coordinate lists, find [0,1] ∩ [1,2].','Given two coordinate lists, find (0,1) ∩ [1,2].','Given two coordinate lists, find [0,1] ∩ (1,2).','Given two coordinate lists find [0,1] ∩ [1,2].']},
    {kind:'intersection interpreted as lists', legacy:'n-qz6c3w', prompts:['Find [0,1] ∩ [1,2] as lists.','Find (0,1) ∩ [1,2] as lists.']},
    {kind:'separate instruction declaring list operands', legacy:'14-yrc4eo', prompts:['Treat both pairs as lists. Find [3,4] ∩ [1,2].','Treat both pairs as lists. Find (3,4) ∩ [1,2].','Treat both pairs as lists Find [3,4] ∩ [1,2].']},
    {kind:'union of declared vectors', legacy:'w-p6bi9b', prompts:['Given two vectors, find [0,1] ∪ [1,2].','Given two vectors, find (0,1) ∪ (1,2).']},
    {kind:'grouped intersection interpreted as coordinate lists', legacy:'y-k8sw1k', prompts:['Find ([0,1] ∩ [1,2]) as coordinate lists.','Find ((0,1) ∩ [1,2]) as coordinate lists.']},
    {kind:'three-operand intersection interpreted as lists', legacy:'t-1j02dj0', prompts:['Find [0,1] ∩ [1,2] ∩ [2,3] as lists.','Find (0,1) ∩ (1,2) ∩ [2,3] as lists.']},
    {kind:'a function named interval', legacy:'y-wvgtmr', prompts:['Evaluate the function interval[0,1].','Evaluate the function interval(0,1).']},
    {kind:'a TeX map named interval', legacy:'17-zyraf2', prompts:[String.raw`Evaluate the map $\operatorname{interval}[0,1]$.`,String.raw`Evaluate the map $\operatorname{interval}(0,1)$.`]},
    {kind:'indexing a named matrix of sets', legacy:'13-j5r1b5', prompts:['Given the matrix A of sets, is 0 ∈ A[0,1]?','Given the matrix A of sets, is 0 ∈ A(0,1)?']},
    {kind:'indexing a matrix declared after the pair', legacy:'11-6i057h', prompts:['Is 0 ∈ A[0,1] if A is a matrix of sets?','Is 0 ∈ A(0,1) if A is a matrix of sets?']},
  ])('save_progress preserves the exact legacy key for $kind',async({legacy,prompts})=>{
    const c=ctxWith({items:true,recheck_v2:true});
    const events=prompts.map(item=>({kind:'attempt',text:'Answered',outcome:'demonstrated',item}));

    await saveProgress(c,{project:'topo',session:'S2',events});

    const request=c.batch.find(op=>op.op==='rpc'&&op.fn==='save_progress');
    const fingerprints=request.args.p_payload.events.map((event:{fp:string})=>event.fp);
    expect(fingerprints).toEqual(prompts.map(()=>legacy));
  });
  it.each([
    {kind:'vector and function notation',prompts:[
      'Take the vector [3,4]. Is zero in the interval [0,1]? Evaluate distance [x,y].',
      'Take the vector (3,4). Is zero in the interval [0,1]? Evaluate distance(x,y).',
      'Take the vector [3,4]. Is zero in the interval (0,1)? Evaluate distance [x,y].',
      'Take the vector (3,4). Is zero in the interval (0,1)? Evaluate distance(x,y).',
    ]},
    {kind:'trailing instructions',prompts:[
      'Compare the intervals [0,1] [give reasons, please].',
      'Compare the intervals [0,1] (give reasons, please).',
      'Compare the intervals (0,1) [give reasons, please].',
      'Compare the intervals (0,1) (give reasons, please).',
    ]},
    {kind:'typed list operands in a later expression',prompts:[
      'Is zero in [0,1]? Find [3,4] ∩ [1,2] as lists.',
      'Is zero in [0,1]? Find (3,4) ∩ (1,2) as lists.',
      'Is zero in (0,1)? Find [3,4] ∩ [1,2] as lists.',
      'Is zero in (0,1)? Find (3,4) ∩ (1,2) as lists.',
    ]},
    {kind:'typed list operands in an earlier expression',prompts:[
      'Given two coordinate lists, find [3,4] ∩ [1,2]. Is zero in [0,1]?',
      'Given two coordinate lists, find (3,4) ∩ (1,2). Is zero in [0,1]?',
      'Given two coordinate lists, find [3,4] ∩ [1,2]. Is zero in (0,1)?',
      'Given two coordinate lists, find (3,4) ∩ (1,2). Is zero in (0,1)?',
    ]},
  ])('save_progress preserves only interval boundaries alongside $kind',async({prompts})=>{
    const c=ctxWith({items:true,recheck_v2:true});
    const events=prompts.map(item=>({kind:'attempt',text:'Answered',outcome:'demonstrated',item}));

    await saveProgress(c,{project:'topo',session:'S2',events});

    const request=c.batch.find(op=>op.op==='rpc'&&op.fn==='save_progress');
    const [closedSquare,closedRound,openSquare,openRound]=request.args.p_payload.events.map((event:{fp:string})=>event.fp);
    expect(closedSquare).toBe(closedRound);
    expect(openSquare).toBe(openRound);
    expect(closedSquare).not.toBe(openSquare);
  });
  it('start_session marks the sessions it interrupts as abandoned only under recheck_v2',async()=>{
    const old=sessionRow({id:'s0',number:1,checkpoint_id:'other',last_activity_at:'2026-11-17T00:00:00Z'});
    vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-17T06:00:00Z'));
    try{
      const on=ctxWith({recheck_v2:true},{sessions:[old]});await startSession(on,{project:'topo',goal:'g',client:'claude'});
      expect(on.batch.find(op=>op.table==='sessions'&&op.op==='update')?.values.abandoned).toBe(true);
      const off=ctxWith({},{sessions:[old]});await startSession(off,{project:'topo',goal:'g',client:'claude'});
      expect(off.batch.find(op=>op.table==='sessions'&&op.op==='update')?.values).not.toHaveProperty('abandoned');
    }finally{vi.useRealTimers()}
  });
});
describe('rules text',()=>{
  it('is the old text with every flag off, and has no WARM and at most 10 lines with them on',()=>{
    expect(studyRules({})).toContain('Ask WARM questions first');
    for(const f of [{recheck_v2:true},{time_block:true,recheck_v2:true}]){
      const t=studyRules(f);expect(t).not.toMatch(/WARM/);expect(t.split('\n').length).toBeLessThanOrEqual(10);
      expect(t).toContain('recall:true');
    }
    expect(studyRules({time_block:true})).toContain('only from TIME');
  });
});
