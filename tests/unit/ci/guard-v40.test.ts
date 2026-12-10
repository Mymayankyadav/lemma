import {describe,expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
// @ts-expect-error plain ESM script
import {evaluateScope,classifyTitle} from '../../../scripts/ci/scope.mjs'
// @ts-expect-error plain ESM script
import {evaluateMerge,mergeTexts} from '../../../scripts/ci/approve.mjs'
// @ts-expect-error plain ESM script
import {parseVerdict,parseReady,forHead} from '../../../scripts/ci/verdicts.mjs'
// @ts-expect-error plain ESM script
import {loadBoard,boardTaskFor,boardTaskId,scopeFindings,orderApprovals,commitTrailers,BOARD_URL} from '../../../scripts/ci/board.mjs'
// @ts-expect-error plain ESM script
import {parseLine1} from '../../../scripts/ci/gh.mjs'
// @ts-expect-error plain ESM script
import {validAgentName} from '../../../scripts/ci/lib.mjs'

// v4.0: tasks live on the lemma-control board; CI reads board/tasks.json (published by the foreman).
const BOARD:any={
 'OS-L6':{repo:'lemma',title:'Migration L1',lane:'roadmap',lock:true,done:false,scope:['supabase/migrations/**','tests/**'],scope_open:false,scope_unreadable:[],pr:1943},
 'OS-L7':{repo:'lemma',title:'Migration L3',lane:'roadmap',lock:false,done:false,scope:['supabase/migrations/**','src/life/**','tests/**'],scope_open:false,scope_unreadable:[]},
 'OS-L8':{repo:'lemma',title:'Memories',lane:'roadmap',lock:false,done:false,scope:['src/memory/**'],scope_open:false,scope_unreadable:['the Inbox screens']},
 'OS-L1':{repo:'lemma',title:'Contracts',lane:'roadmap',lock:false,done:true,scope:['contracts/**'],scope_open:false,scope_unreadable:[]},
 'OS-L25':{repo:'lemma',title:'Freeze android',lane:'control',lock:false,done:false,scope:[],scope_open:false,scope_unreadable:[]},
 'BUG1747':{repo:'lemma',title:'Fix core bug #1747',lane:'bugs',lock:false,done:false,scope:[],scope_open:true,scope_unreadable:[]},
 'N239':{repo:'lemma',title:'N239 repairs',lane:'bugs',lock:false,done:false,scope:[],scope_open:true,scope_unreadable:[],pr:1862},
 'B11':{repo:'lemma-browser',title:'Rule engine',lane:'roadmap',lock:true,done:false,scope:['app/**'],scope_open:false,scope_unreadable:[]},
}
const PROT={paths:['AGENTS.md','.github/**','ci/**','scripts/ci/**'],testGlobs:[]}
const NEXT='# NEXT\n\n## N256 Legacy\nDone = x\nScope: a\nNot: b\n\n## N309 Held\nDone = y\nScope: a\nNot: b\n'
const NOW=new Date('2026-12-04T10:00:00Z')
const f=(filename:string,status='added',patch='@@\n+x')=>({filename,status,patch})
const sctx=(over:any={})=>({title:'OS-L7 Migration L3',body:'Task: OS-L7 · Agent: chat-2#k7q3\n\nbody',number:2001,board:BOARD,
 files:[f('src/life/a.ts'),f('tests/unit/life/a.test.ts')],baseNext:NEXT,headNext:NEXT,openPrs:[],protectedCfg:PROT,now:NOW,
 createdAt:'2026-12-04T09:00:00Z',...over})
const rules=(c:any)=>evaluateScope(c).failures.map((x:any)=>x.rule)

describe('v4.0 titles, line 1 and names',()=>{
 it('OS-L<n> titles are tasks; N-items, bugs and rules keep their kinds',()=>{
  expect(classifyTitle('OS-L6 Migration L1: life access tables')).toEqual({kind:'task',id:'OS-L6'})
  expect(classifyTitle('OS-L18a Browser contracts')).toEqual({kind:'task',id:'OS-L18a'})
  expect(classifyTitle('OS-L6')).toEqual({kind:null})
  expect(classifyTitle('N239 repairs').kind).toBe('item')
  expect(classifyTitle('bug #1747 fix').kind).toBe('bug')
 })
 it('line 1 "Task: <ID> · Agent: <name>" and the legacy form both parse',()=>{
  expect(parseLine1('Task: OS-L6 · Agent: codex-C-OS-L6-1\n\nx')).toMatchObject({agent:'codex-C-OS-L6-1',item:'OS-L6',task:true})
  expect(parseLine1('Agent: lemma-1 · Item: N1')).toMatchObject({agent:'lemma-1',item:'N1'})
 })
 it('codex-<order id> names are valid for builders, continuations, debuggers and reviewers',()=>{
  for(const n of ['codex-B-A9-1','codex-C-OS-L6-1','codex-D-B11-2','codex-R-B11-b08f629-2']) expect(validAgentName(n)).toBe(true)
  for(const n of ['codex-x','codex-Z-A9-1','codex-']) expect(validAgentName(n)).toBe(false)
 })
})

describe('v4.0 scope: board tasks',()=>{
 it('a task PR inside its Scope passes, with docs/current/<ID>.md always allowed',()=>{
  expect(rules(sctx({files:[f('src/life/a.ts'),f('tests/unit/life/a.test.ts'),f('docs/current/OS-L7.md')]}))).toEqual([])
 })
 it('the board must be readable for an OS-L task',()=>{
  const r=evaluateScope(sctx({board:null,boardError:'HTTP 404'}))
  expect(r.failures.map((x:any)=>x.rule)).toEqual(['TASK-BOARD'])
  expect(r.failures[0].msg).toContain('HTTP 404')
 })
 it('unknown, other-repo, done and Control-lane tasks fail',()=>{
  expect(rules(sctx({title:'OS-L99 nothing',body:'Task: OS-L99 · Agent: chat-2#k7q3'}))).toContain('TASK-ID')
  expect(rules(sctx({title:'OS-L1 Contracts',body:'Task: OS-L1 · Agent: chat-2#k7q3',files:[f('contracts/a.json')]}))).toEqual(['TASK-DONE'])
  expect(rules(sctx({title:'OS-L25 Freeze',body:'Task: OS-L25 · Agent: chat-2#k7q3',files:[]}))).toEqual(['TASK-CONTROL'])
  expect(boardTaskId('B11 Rule engine',BOARD)).toBeNull()
 })
 it('line 1 must name the task the title names',()=>{
  const r=evaluateScope(sctx({body:'Task: OS-L8 · Agent: chat-2#k7q3'}))
  expect(r.failures.map((x:any)=>x.rule)).toEqual(['TASK-LINE-1'])
  expect(r.failures[0].msg).toContain('Task: OS-L7 · Agent: <your name>')
 })
 it('a path outside the Scope fails; prose in the Scope line turns that into a reviewer hint',()=>{
  const r=evaluateScope(sctx({files:[f('src/life/a.ts'),f('src/other.ts')]}))
  expect(r.failures.map((x:any)=>x.rule)).toEqual(['TASK-SCOPE'])
  expect(r.failures[0].msg).toContain('src/other.ts')
  expect(r.failures[0].msg).toContain('Notes for Control')
  const h=evaluateScope(sctx({title:'OS-L8 Memories',body:'Task: OS-L8 · Agent: chat-2#k7q3',files:[f('src/memory/a.ts'),f('src/inbox/x.ts')]}))
  expect(h.failures).toEqual([])
  expect(h.warnings.join(' ')).toMatch(/Outside OS-L8's Scope.*the Inbox screens.*src\/inbox\/x\.ts/)
 })
 it('protected paths and additive migrations still apply to tasks',()=>{
  expect(rules(sctx({files:[f('src/life/a.ts'),f('.github/workflows/x.yml')]}))).toEqual(expect.arrayContaining(['PROTECTED-PATH','TASK-SCOPE']))
  const drop=f('supabase/migrations/20261204000000_x.sql','added','@@\n+drop table public.cards;')
  expect(rules(sctx({files:[drop]}))).toContain('MIGRATION-ADDITIVE')
 })
 it('a second open PR for the same task fails',()=>{
  const r=evaluateScope(sctx({openPrs:[{number:5,body:'Task: OS-L7 · Agent: codex-B-OS-L7-1'}]}))
  expect(r.failures.map((x:any)=>x.rule)).toEqual(['ONE-PR-PER-ITEM'])
  expect(r.failures[0].msg).toContain('continue the existing PR only if your prompt or order names it')
 })
 it('board tasks may not add or edit NEXT.md items',()=>{
  const added=NEXT+'\n## N400 New\nDone = z\nScope: a\nNot: b\n'
  expect(rules(sctx({files:[f('src/life/a.ts'),f('NEXT.md','modified')],headNext:added}))).toEqual(['NEXT-MD'])
 })
 it('a bugs-lane task has an open Scope and needs only the bug label (Control checked it)',()=>{
  const c=sctx({title:'bug #1747 keep notes',body:'Task: BUG1747 · Agent: chat-3#ab12',files:[f('src/anything.ts'),f('tests/unit/x.test.ts')],
   issue:{state:'open',isPr:false,labels:['bug']}})
  expect(rules(c)).toEqual([])
  expect(rules({...c,board:null})).toContain('ISSUE-LABELS')
 })
 it('an in-flight PR the board names as the task PR keeps its N-id title and legacy line 1',()=>{
  const c=sctx({number:1943,title:'N309 Life access and revocation (OS-L6)',body:'Agent: chat-438003#abf8 · Item: N309',
   files:[f('supabase/migrations/20261201000000_life.sql','added','@@\n+create table public.life_access (id uuid);'),f('tests/unit/life.test.ts')]})
  expect(rules(c)).toEqual([])
  expect(rules({...c,board:{}})).toEqual(['NEXT-MD-DONE'])
  // its docs/current note may keep the legacy id
  expect(rules({...c,files:[...c.files,f('docs/current/N309.md')]})).toEqual([])
  expect(rules({...c,files:[...c.files,f('docs/current/N310.md')]})).toEqual(['TASK-SCOPE'])
  expect(boardTaskFor(1943,'N309 x',BOARD)).toEqual({id:'OS-L6',via:'pr'})
  expect(boardTaskFor(77,'OS-L7 x',BOARD)).toEqual({id:'OS-L7',via:'title'})
  expect(boardTaskFor(77,'N1 x',BOARD)).toBeNull()
 })
 it('a board N-item is not asked to delete its NEXT.md block, but may still do so',()=>{
  const c=sctx({number:1862,title:'N239 repairs',body:'Agent: chat-742#q8m2 · Item: N239',files:[f('src/a.ts'),f('tests/unit/a.test.ts')],baseNext:NEXT+'\n## N239 x\nDone = a\nScope: a\nNot: b\n'})
  c.headNext=c.baseNext
  expect(rules(c)).toEqual([])
  expect(rules({...c,files:[...c.files,f('NEXT.md','modified')],headNext:NEXT})).toEqual([])
 })
 it('legacy N-items that are not on the board keep the v3 rules',()=>{
  const c=sctx({number:3000,title:'N256 legacy',body:'Agent: lemma-1 · Item: N256',files:[f('src/a.ts')]})
  expect(rules(c)).toEqual(['NEXT-MD-DONE'])
 })
 it('scopeFindings: open Scope for bugs, hint when the Scope line has prose',()=>{
  expect(scopeFindings(BOARD.BUG1747,'BUG1747',['x/y.ts'])).toEqual({outside:[],hint:false})
  expect(scopeFindings(BOARD['OS-L7'],'OS-L7',['docs/current/OS-L7.md','src/life/a.ts','README.md'])).toEqual({outside:['README.md'],hint:false})
  expect(scopeFindings(BOARD['OS-L8'],'OS-L8',['b.ts']).hint).toBe(true)
 })
})

describe('v4.0 verdicts and Ready',()=>{
 const H='c'.repeat(40)
 it('parses the four order-signed verdicts',()=>{
  const line2=`Order: R-OS-L7-c0ffee1-1 · Head: ${H} · Agent: codex-R-OS-L7-c0ffee1-1`
  expect(parseVerdict(`Approve\n${line2}`)).toMatchObject({kind:'approve',order:'R-OS-L7-c0ffee1-1',head:H,agent:'codex-R-OS-L7-c0ffee1-1',format:'order'})
  expect(parseVerdict(`Fixed, re-review\n${line2}`)).toMatchObject({kind:'fixed'})
  expect(parseVerdict(`Rework\n${line2}\n1. wrong table`)).toMatchObject({kind:'changes',what:'1. wrong table'})
  expect(parseVerdict(`Spec question\n${line2}\nDone 3 contradicts Not`)).toMatchObject({kind:'changes',verdict:'spec question'})
  expect(parseVerdict(`Approve\nOrder: R-1 · Head: abc · Agent: x`)).toBeNull()
  expect(parseVerdict(`Approved\n${line2}`)).toBeNull()
 })
 it('parses the v4 Ready and binds it to its head',()=>{
  expect(parseReady(`Ready · Head: ${H}\nAgent: chat-2#k7q3`)).toEqual({agent:'chat-2#k7q3',head:H,format:'v4'})
  expect(parseReady(`Ready · Head: ${H}`)).toBeNull()
  expect(parseReady(`Ready · Head: ${H}\nAgent: chat-2#k7q3\nplease look`)).toBeNull()
  // A footer after a `---` line is not part of the Ready, as for verdicts; anything else after the Agent line still is.
  expect(parseReady(`Ready · Head: ${H}\nAgent: chat-2#k7q3\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_`)).toEqual({agent:'chat-2#k7q3',head:H,format:'v4'})
  expect(parseReady(`Ready · Head: ${H}\nAgent: chat-2#k7q3\nplease look\n\n---\nfooter`)).toBeNull()
  const r={body:`Ready · Head: ${H}\nAgent: x`,created_at:'t'}
  expect(forHead([r],H)).toHaveLength(1)
  expect(forHead([r],'d'.repeat(40))).toHaveLength(0)
  expect(forHead([{...r,updated_at:'u'}],H)).toHaveLength(0)
 })
 it('commit trailers name the PR\'s committers',()=>{
  expect([...commitTrailers([{commit:{message:'fix\n\nAgent: chat-2#k7q3'}},{commit:{message:'x\nAgent: codex-R-A-1\n'}}])]).toEqual(['chat-2#k7q3','codex-R-A-1'])
 })
 it('orderApprovals counts one approval per existing order, signed by that order, from a non-committer, on the head',()=>{
  const v=(order:string,over:any={})=>({kind:'approve',format:'order',order,head:H,agent:`codex-${order}`,...over})
  const orders=new Set(['R-A-1','R-A-2','R-A-3'])
  const trailers=new Set(['codex-R-A-3'])
  const standing=[v('R-A-1'),v('R-A-1',{agent:'codex-R-A-1x'}),v('R-A-2',{head:'d'.repeat(40)}),v('R-A-3'),v('R-A-9'),
   {kind:'approve',agent:'lemma-2'},v('R-A-2',{agent:'codex-R-A-1'})]
  expect(orderApprovals({standing,head:H,orders,trailers}).map((x:any)=>x.order)).toEqual(['R-A-1'])
 })
 it('a Claude-crew reviewer signs claude-<order>; another order\'s name still does not count',()=>{
  for(const n of ['claude-R-BF2-5a47d52-1','claude-C-OS-L28-1']) expect(validAgentName(n)).toBe(true)
  for(const n of ['claude','claude-x','claude-Z-A9-1']) expect(validAgentName(n)).toBe(false)
  const v=(order:string,agent:string)=>({kind:'approve',format:'order',order,head:H,agent})
  const orders=new Set(['R-A-1','R-A-2'])
  const standing=[v('R-A-1','claude-R-A-1'),v('R-A-2','claude-R-A-1')]
  expect(orderApprovals({standing,head:H,orders,trailers:new Set(['claude-R-A-2'])}).map((x:any)=>x.order)).toEqual(['R-A-1'])
 })
})

describe('v4.0 merge bot',()=>{
 const H='e'.repeat(40)
 const at=(m:number)=>`2026-12-04T10:${String(m).padStart(2,'0')}:00Z`
 const cm=(id:number,body:string,m:number)=>({id,body,created_at:at(m),author_association:'COLLABORATOR'})
 const ready=(agent='chat-2#k7q3',m=5)=>cm(1,`Ready · Head: ${H}\nAgent: ${agent}`,m)
 const appr=(order:string,m=6,id=2)=>cm(id,`Approve\nOrder: ${order} · Head: ${H} · Agent: codex-${order}`,m)
 const mctx=(over:any={})=>({
  pr:{number:2001,title:'OS-L7 Migration L3',body:'Task: OS-L7 · Agent: chat-2#k7q3\n\nbody',draft:false,state:'open',baseRef:'main',headSha:H,headRepo:'o/r',labels:['ready']},
  defaultBranch:'main',repo:'o/r',comments:[ready(),appr('R-OS-L7-eeeeeee-1')],headCommitDate:at(0),
  checks:{'fast-gate':'success',scope:'success'},s0:[],board:BOARD,orders:new Set(['R-OS-L7-eeeeeee-1','R-OS-L7-eeeeeee-2','R-OS-L6-eeeeeee-1','R-OS-L6-eeeeeee-2']),
  trailers:new Set(['chat-2#k7q3']),now:Date.parse(at(30)),...over})
 it('merges a board task with Ready, one order approval, the ready label and green checks',()=>{
  const r=evaluateMerge(mctx())
  expect(r.reasons).toEqual([])
  expect(r.merge).toBe(true)
  expect(r.task).toBe('OS-L7')
  expect(mergeTexts(r,mctx().pr.body).commitMessage).toContain('Approved by Agent: codex-R-OS-L7-eeeeeee-1')
 })
 it('needs the ready label, no hold label, green checks and no S0',()=>{
  expect(evaluateMerge(mctx({pr:{...mctx().pr,labels:[]}})).merge).toBe(false)
  expect(evaluateMerge(mctx({pr:{...mctx().pr,labels:['ready','hold']}})).reasons.join(' ')).toContain('hold label')
  expect(evaluateMerge(mctx({checks:{'fast-gate':'skipped',scope:'success'}})).merge).toBe(false)
  expect(evaluateMerge(mctx({s0:[7]})).merge).toBe(false)
 })
 it('a continuation builder may post Ready; a Ready for another head does not count',()=>{
  expect(evaluateMerge(mctx({comments:[ready('codex-C-OS-L7-1'),appr('R-OS-L7-eeeeeee-1')]})).merge).toBe(true)
  const old=cm(1,`Ready · Head: ${'f'.repeat(40)}\nAgent: chat-2#k7q3`,5)
  expect(evaluateMerge(mctx({comments:[old,appr('R-OS-L7-eeeeeee-1')]})).merge).toBe(false)
 })
 it('only order-signed approvals count for a board task',()=>{
  const legacy=cm(2,`Approve · Agent: lemma-2\n---\nHead: ${H}`,6)
  const r=evaluateMerge(mctx({comments:[ready(),legacy]}))
  expect(r.merge).toBe(false)
  expect(r.reasons.join(' ')).toContain('0 of 1 order-signed approval')
  expect(r.reasons.join(' ')).toContain('it is not order-signed')
  const unknown=evaluateMerge(mctx({comments:[ready(),appr('R-OS-L7-eeeeeee-9')]}))
  expect(unknown.merge).toBe(false)
  expect(unknown.reasons.join(' ')).toContain('is not a reviewer order in lemma-control')
 })
 it('a claude-<order> approval merges like a codex one; a wrong order name is named in the reason',()=>{
  const claude=(order:string,agent=`claude-${order}`)=>cm(2,`Approve\nOrder: ${order} · Head: ${H} · Agent: ${agent}`,6)
  expect(evaluateMerge(mctx({comments:[ready(),claude('R-OS-L7-eeeeeee-1')]})).merge).toBe(true)
  const wrong=evaluateMerge(mctx({comments:[ready(),claude('R-OS-L7-eeeeeee-1','claude-R-OS-L7-eeeeeee-2')]}))
  expect(wrong.merge).toBe(false)
  expect(wrong.reasons.join(' ')).toContain('it is not signed codex-R-OS-L7-eeeeeee-1 (or claude-R-OS-L7-eeeeeee-1)')
 })
 it('an approver with a commit in the PR does not count (Fixed, re-review needs a fresh reviewer)',()=>{
  const r=evaluateMerge(mctx({trailers:new Set(['chat-2#k7q3','codex-R-OS-L7-eeeeeee-1'])}))
  expect(r.merge).toBe(false)
  expect(r.reasons.join(' ')).toContain('has a commit in this PR')
 })
 it('a 🔒 task needs two approvals from different orders',()=>{
  const pr={...mctx().pr,number:1943,title:'N309 Life access and revocation (OS-L6)',body:'Agent: chat-438003#abf8 · Item: N309'}
  const one=evaluateMerge(mctx({pr,comments:[ready(),appr('R-OS-L6-eeeeeee-1')]}))
  expect(one.merge).toBe(false)
  expect(one.reasons.join(' ')).toContain('1 of 2 order-signed approval(s)')
  const two=evaluateMerge(mctx({pr,comments:[ready(),appr('R-OS-L6-eeeeeee-1'),appr('R-OS-L6-eeeeeee-2',7,3)]}))
  expect(two.reasons).toEqual([])
  expect(two.merge).toBe(true)
  expect(mergeTexts(two,pr.body).note).toContain('codex-R-OS-L6-eeeeeee-1, codex-R-OS-L6-eeeeeee-2')
 })
 it('Rework and Spec question block the merge; an approval for an old head is void',()=>{
  const rework=cm(4,`Rework\nOrder: R-OS-L7-eeeeeee-2 · Head: ${H} · Agent: codex-R-OS-L7-eeeeeee-2\n1. wrong`,8)
  const r=evaluateMerge(mctx({comments:[ready(),appr('R-OS-L7-eeeeeee-1'),rework]}))
  expect(r.merge).toBe(false)
  expect(r.addChangesLabel).toBe(true)
  const old=cm(2,`Approve\nOrder: R-OS-L7-eeeeeee-1 · Head: ${'f'.repeat(40)} · Agent: codex-R-OS-L7-eeeeeee-1`,6)
  expect(evaluateMerge(mctx({comments:[ready(),old]})).merge).toBe(false)
 })
 it('an OS-L PR is not merged when the board cannot be read',()=>{
  const r=evaluateMerge(mctx({board:null,boardError:'HTTP 404'}))
  expect(r.merge).toBe(false)
  expect(r.reasons.join(' ')).toContain('the task board could not be read')
 })
 it('an incident fix PR counts an order-signed approval from a reviewer order (v4.2), and still the v3 form',()=>{
  const pr={...mctx().pr,number:2024,title:'incident #2023 dock positioning',body:'Agent: chat-926484#bwvk · Item: incident #2023',labels:['ready']}
  const signed=evaluateMerge(mctx({pr,s0:[2023],trailers:new Set(['chat-926484#bwvk']),orders:new Set(['R-INC2023-eeeeeee-1']),comments:[ready('chat-926484#bwvk'),appr('R-INC2023-eeeeeee-1')]}))
  expect(signed.reasons).toEqual([])
  expect(signed.merge).toBe(true)
  expect(evaluateMerge(mctx({pr,s0:[2023],orders:new Set(),comments:[ready('chat-926484#bwvk'),appr('R-INC2023-eeeeeee-1')]})).merge).toBe(false)
  expect(evaluateMerge(mctx({pr,s0:[2023],orders:new Set(['R-INC2023-eeeeeee-1']),trailers:new Set(['codex-R-INC2023-eeeeeee-1']),comments:[ready('chat-926484#bwvk'),appr('R-INC2023-eeeeeee-1')]})).merge).toBe(false)
  const v3=[cm(1,`Ready · Agent: chat-926484#bwvk\n---\nHead: ${H}`,5),cm(2,`Approve · Agent: lemma-2\n---\nHead: ${H}`,6)]
  expect(evaluateMerge(mctx({pr,s0:[2023],orders:new Set(),comments:v3})).merge).toBe(true)
 })
 it('legacy N-items keep the v3 signals and ignore order verdicts',()=>{
  const pr={...mctx().pr,number:3000,title:'N256 legacy',body:'Agent: lemma-1 · Item: N256',labels:[]}
  const v3=[cm(1,`Ready · Agent: lemma-1\n---\nHead: ${H}`,5),cm(2,`Approve · Agent: lemma-2\n---\nHead: ${H}`,6)]
  expect(evaluateMerge(mctx({pr,comments:v3})).merge).toBe(true)
  expect(evaluateMerge(mctx({pr,comments:[v3[0],appr('R-OS-L7-eeeeeee-1')]})).merge).toBe(false)
 })
})

describe('v4.0 board loading',()=>{
 const ok=(tasks:any)=>({ok:true,status:200,json:async()=>({version:1,tasks})})
 it('reads the published tasks.json, then the API with CI_BOT_TOKEN while the repo is private',async()=>{
  const calls:string[]=[]
  expect(await loadBoard(async(u:string)=>{calls.push(u);return ok({A:1})},'')).toEqual({A:1})
  expect(calls).toEqual([BOARD_URL])
  const seen:any[]=[]
  const fake=async(u:string,o:any)=>{seen.push([u,o.headers.authorization]);return u===BOARD_URL?{ok:false,status:404}:ok({B:2})}
  expect(await loadBoard(fake,'tok')).toEqual({B:2})
  expect(seen[1]).toEqual(['https://api.github.com/repos/Mymayankyadav/lemma-control/contents/board/tasks.json','Bearer tok'])
  await expect(loadBoard(async()=>({ok:false,status:404}),'')).rejects.toThrow('HTTP 404')
 })
})

describe('v4.0 workflows',()=>{
 it('fast-gate runs only with the ready label or a dispatch, and is skipped (never failed) without it',()=>{
  const y=readFileSync('.github/workflows/pr-gate.yml','utf8')
  expect(y).toContain("if: github.event_name == 'workflow_dispatch' || contains(github.event.pull_request.labels.*.name, 'ready')")
  expect(y).toContain("if: always() && needs.changes.result != 'skipped'")
 })
 it('adding the ready label dispatches the PR gate on the PR head',()=>{
  const y=readFileSync('.github/workflows/ready-label.yml','utf8')
  expect(y).toContain("github.event.label.name == 'ready'")
  expect(y).toContain('actions/workflows/pr-gate.yml/dispatches')
  expect(y).not.toMatch(/actions\/checkout/)
 })
 it('review-merge wakes on the v4 verdict words',()=>{
  const y=readFileSync('.github/workflows/review-merge.yml','utf8')
  for(const w of ['Rework','Spec question','Fixed']) expect(y).toContain(`startsWith(github.event.comment.body, '${w}')`)
 })
 it('the sweep no longer adds lease-expired, and the ready and hold labels exist',()=>{
  const s=readFileSync('scripts/ci/sweep.mjs','utf8')
  expect(s).not.toMatch(/addLabels\([^)]*lease-expired/)
  const names=JSON.parse(readFileSync('ci/labels.json','utf8')).map((l:any)=>l.name)
  expect(names).toEqual(expect.arrayContaining(['ready','hold']))
 })
})
