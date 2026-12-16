import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
// @ts-expect-error plain ESM script
import {planE2e,FULL_LABEL} from '../../../scripts/ci/e2e-plan.mjs'
// @ts-expect-error plain ESM script
import {evaluateMerge,e2eClaim,e2eMode} from '../../../scripts/ci/approve.mjs'

// Owner, 9 Dec 2026 (docs/current/ci-e2e-claims.md): the PR gate runs one audit e2e shard; the reviewers' own
// `E2E: <passed>/<total> passed` claims cover the rest, and without a passing claim CI runs every shard first.
describe('PR gate e2e plan',()=>{
 const H='0000000a'+'f'.repeat(32)
 it('runs one audit shard chosen by the head commit for an agent PR',()=>{
  expect(planE2e({all:true,agent:'codex-C-OS-L58-3',headSha:H,pr:2077})).toMatchObject({mode:'audit',shards:[1+(10%16)],total:16})
  expect(planE2e({all:false,agent:'codex-C-OS-L58-3',headSha:H,pr:2077})).toMatchObject({mode:'audit',shards:[1+(10%4)],total:4})
  for(const sha of ['00000000','ffffffff','12345678','deadbeef']){
   const p=planE2e({all:true,agent:'chat-2#k7q3',headSha:sha+'0'.repeat(32),pr:1})
   expect(p.shards).toHaveLength(1)
   expect(p.shards[0]).toBeGreaterThanOrEqual(1)
   expect(p.shards[0]).toBeLessThanOrEqual(16)
  }
 })
 it('runs every shard with the full-e2e label, for CI and rules PRs, and when anything is unknown',()=>{
  const every16=[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]
  expect(planE2e({all:true,labels:['ready',FULL_LABEL],agent:'codex-x',headSha:H,pr:1})).toMatchObject({mode:'full',shards:every16})
  expect(planE2e({all:true,agent:'ci',headSha:H,pr:1}).mode).toBe('full')
  expect(planE2e({all:true,agent:'owner-setup-control',headSha:H,pr:1}).mode).toBe('full')
  expect(planE2e({all:true,agent:null,headSha:H,pr:1}).mode).toBe('full')
  expect(planE2e({all:true,agent:'codex-x',headSha:H,pr:null}).mode).toBe('full')
  expect(planE2e({all:false,agent:'codex-x',headSha:'',pr:1})).toMatchObject({mode:'full',shards:[1,2,3,4]})
 })
 it('pr-gate.yml takes the matrix and the shard count from the plan',()=>{
  const y=readFileSync('.github/workflows/pr-gate.yml','utf8')
  expect(y).toContain('run: node scripts/ci/e2e-plan.mjs')
  expect(y).toContain('shard: ${{ fromJSON(needs.changes.outputs.e2e_shards) }}')
  expect(y).toContain('--shard=${{ matrix.shard }}/${{ needs.changes.outputs.e2e_total }}')
  expect(y).toContain('name: e2e-affected-${{ matrix.shard }}-of-${{ needs.changes.outputs.e2e_total }}')
 })
})

describe('E2E claims and modes',()=>{
 it('reads the claim line anywhere in a verdict',()=>{
  expect(e2eClaim('Approve\nOrder: R-1 · Head: x · Agent: codex-R-1\n\nTests run:\nE2E: 331/331 passed (Chromium, 18 specs)')).toEqual({passed:331,total:331})
  expect(e2eClaim('E2E: 12 / 14 passed')).toEqual({passed:12,total:14})
  expect(e2eClaim('Chromium passed 331 of 333 cases')).toBeNull()
  expect(e2eClaim(undefined)).toBeNull()
 })
 it('tells a full run from an audit shard by the latest run of each shard',()=>{
  const r=(name:string,conclusion:string|null,m=0)=>({name,conclusion,started_at:`2026-12-09T07:${String(m).padStart(2,'0')}:00Z`})
  expect(e2eMode([r('fast-gate','success')])).toBe('none')
  expect(e2eMode([r('e2e-affected-3-of-8','success')])).toBe('audit')
  expect(e2eMode([1,2,3,4].map((i)=>r(`e2e-affected-${i}-of-4`,'success')))).toBe('full')
  expect(e2eMode([1,2,3,4].map((i)=>r(`e2e-affected-${i}-of-4`,i===2?'failure':'success')))).toBe('audit')
  expect(e2eMode([...[1,2,3,4].map((i)=>r(`e2e-affected-${i}-of-4`,i===2?'failure':'success')),r('e2e-affected-2-of-4','success',5)])).toBe('full')
  expect(e2eMode([1,2,3,4,5,6,7].map((i)=>r(`e2e-affected-${i}-of-8`,'success')))).toBe('audit')
 })
})

describe('the merge bot needs a passing claim on an audited head',()=>{
 const H='e'.repeat(40)
 const BOARD:any={'OS-L7':{repo:'lemma',title:'Migration L3',lane:'roadmap',lock:false,done:false,scope:['src/**'],scope_open:false,scope_unreadable:[]},
  'OS-L6':{repo:'lemma',title:'Migration L1',lane:'roadmap',lock:true,done:false,scope:['src/**'],scope_open:false,scope_unreadable:[]}}
 const at=(m:number)=>`2026-12-09T10:${String(m).padStart(2,'0')}:00Z`
 const cm=(id:number,body:string,m:number)=>({id,body,created_at:at(m),author_association:'COLLABORATOR'})
 const ready=()=>cm(1,`Ready · Head: ${H}\nAgent: chat-2#k7q3`,5)
 const appr=(order:string,id:number,extra='')=>cm(id,`Approve\nOrder: ${order} · Head: ${H} · Agent: codex-${order}\n\nFindings: none.${extra}`,6+id)
 const ctx=(over:any={})=>({
  pr:{number:2001,title:'OS-L7 Migration L3',body:'Task: OS-L7 · Agent: chat-2#k7q3\n\nbody',draft:false,state:'open',baseRef:'main',headSha:H,headRef:'task/OS-L7',headRepo:'o/r',labels:['ready']},
  defaultBranch:'main',repo:'o/r',comments:[ready(),appr('R-OS-L7-e-1',2,'\nE2E: 40/40 passed')],headCommitDate:at(0),
  checks:{'fast-gate':'success',scope:'success'},s0:[],board:BOARD,orders:new Set(['R-OS-L7-e-1','R-OS-L7-e-2','R-OS-L6-e-1','R-OS-L6-e-2']),
  trailers:new Set(['chat-2#k7q3']),now:Date.parse(at(30)),e2eMode:'audit',...over})
 it('merges an audited head whose approval claims every case passed',()=>{
  const r=evaluateMerge(ctx())
  expect(r.reasons).toEqual([])
  expect(r.merge).toBe(true)
  expect(r.fullE2e).toBe(false)
 })
 it('without a claim, or with a failing one, it does not merge and asks for every shard',()=>{
  for(const extra of ['','\nE2E: 39/40 passed','\nE2E: 0/0 passed']){
   const r=evaluateMerge(ctx({comments:[ready(),appr('R-OS-L7-e-1',2,extra)]}))
   expect(r.merge).toBe(false)
   expect(r.fullE2e).toBe(true)
   expect(r.reasons.join(' ')).toContain(FULL_LABEL)
  }
 })
 it('a 🔒 task needs one passing claim and no failing one across its two approvals',()=>{
  const pr={...ctx().pr,title:'OS-L6 Migration L1',body:'Task: OS-L6 · Agent: chat-2#k7q3\n\nbody'}
  const two=(a:string,b:string)=>evaluateMerge(ctx({pr,comments:[ready(),appr('R-OS-L6-e-1',2,a),appr('R-OS-L6-e-2',3,b)]}))
  expect(two('\nE2E: 40/40 passed','').merge).toBe(true)
  expect(two('\nE2E: 40/40 passed','\nE2E: 38/40 passed').merge).toBe(false)
  expect(two('','').fullE2e).toBe(true)
 })
 it('asks for every shard only once the approvals are in, the audit shard is green and the label is not on yet',()=>{
  const none=[ready()]
  expect(evaluateMerge(ctx({comments:none})).fullE2e).toBe(false)
  expect(evaluateMerge(ctx({comments:[ready(),appr('R-OS-L7-e-1',2)],checks:{'fast-gate':'failure',scope:'success'}})).fullE2e).toBe(false)
  expect(evaluateMerge(ctx({comments:[ready(),appr('R-OS-L7-e-1',2)],pr:{...ctx().pr,labels:['ready',FULL_LABEL]}})).fullE2e).toBe(false)
 })
 it('needs no claim after a full run, when no e2e ran, or when the mode is unknown',()=>{
  for(const e2eMode of ['full','none',undefined]) expect(evaluateMerge(ctx({e2eMode,comments:[ready(),appr('R-OS-L7-e-1',2)]})).merge).toBe(true)
 })
 it('review-merge may start the PR gate again',()=>{
  expect(readFileSync('.github/workflows/review-merge.yml','utf8')).toContain('actions: write')
  expect(JSON.parse(readFileSync('ci/labels.json','utf8')).map((l:any)=>l.name)).toContain(FULL_LABEL)
 })
})
