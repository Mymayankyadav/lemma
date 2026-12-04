import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
// @ts-expect-error plain ESM script
import {reviewRequired,flagsTurnedOn} from '../../../scripts/ci/review-policy.mjs'
// @ts-expect-error plain ESM script
import {canReuse,greenGate} from '../../../scripts/ci/reuse.mjs'
// @ts-expect-error plain ESM script
import {evaluateMerge,mergeTexts} from '../../../scripts/ci/approve.mjs'
// @ts-expect-error plain ESM script
import {needsReviewWanted} from '../../../scripts/ci/verdicts.mjs'

const T0='2026-11-06T01:00:00Z'
const sha='b'.repeat(40)
const c=(body:string,at:string)=>({id:Math.random(),body:body+'\n---\nHead: '+sha,created_at:at,author_association:'OWNER'})
const ctx=(over:any={})=>({pr:{number:7,title:'N1 thing',body:'Agent: lemma-2 · Item: N1',draft:false,state:'open',baseRef:'main',headSha:sha,headRepo:'o/r',labels:[]},
 defaultBranch:'main',repo:'o/r',comments:[],headCommitDate:T0,checks:{'fast-gate':'success',scope:'success'},s0:[],now:Date.parse('2026-11-06T03:00:00Z'),...over})

describe('v3.0 review policy',()=>{
 it('requires review for every PR and retains specialized checks',()=>{
  expect(reviewRequired([{filename:'src/features/a.tsx'},{filename:'CURRENT.md'}]).required).toBe(true)
  expect(reviewRequired([{filename:'supabase/migrations/2026_x.sql'}]).required).toBe(true)
  expect(reviewRequired([{filename:'supabase/functions/mcp/index.ts'}]).why[0]).toContain('deploys to production')
  expect(reviewRequired([{filename:'src/flags.ts',patch:'@@\n+  v6Calendar: false,\n'}]).required).toBe(true)
  expect(reviewRequired([{filename:'src/flags.ts',patch:'@@\n-  v6Shell: false,\n+  v6Shell: true,\n'}]).required).toBe(true)
  expect(flagsTurnedOn('@@\n+  a: true,\n+  b: false,\n-  c: true,\n')).toEqual(['a: true,'])
 })
 it('requires review for v6 app captures, compared with the mockup (#1303)',()=>{
  const r=reviewRequired([{filename:'docs/v6/release-captures/today-day.png'}])
  expect(r.required).toBe(true)
  expect(r.why[0]).toContain('docs/v6/screens/')
  expect(reviewRequired([{filename:'docs/v6/screens/README.md'}]).required).toBe(true)
 })
 it('requires v7 reference and capture review with their own baseline guidance',()=>{
  const golden=reviewRequired([{filename:'docs/v7/golden/today-day.png'}])
  expect(golden.required).toBe(true)
  expect(golden.why[0]).toContain('Owner approval')
  const capture=reviewRequired([{filename:'docs/v7/release-captures/today-day.png'}])
  expect(capture.required).toBe(true)
  expect(capture.why[0]).toContain('docs/v7/golden/')
  expect(capture.why[0]).not.toContain('docs/v6/screens/')
  expect(reviewRequired([{filename:'docs/v7/PLAN.md'}]).required).toBe(true)
 })
 it('even an obsolete no-review flag cannot merge Ready alone',()=>{
  const ready=c('Ready · Agent: lemma-2','2026-11-06T02:00:00Z')
  expect(evaluateMerge(ctx({reviewRequired:false,comments:[ready]})).merge).toBe(false)
  const none=evaluateMerge(ctx({reviewRequired:false,comments:[]}))
  expect(none.merge).toBe(false)
  expect(none.reasons.join(' ')).toContain('has not commented exactly "Ready · Agent: lemma-2" after the last push')
  // Ready before the last push does not count
  expect(evaluateMerge(ctx({reviewRequired:false,comments:[c('Ready · Agent: lemma-2','2026-11-06T00:30:00Z')]})).merge).toBe(false)
  // red checks, changes requested and an S0 still block
  expect(evaluateMerge(ctx({reviewRequired:false,comments:[ready],checks:{'fast-gate':'failure',scope:'success'}})).merge).toBe(false)
  expect(evaluateMerge(ctx({reviewRequired:false,comments:[ready,c('Changes requested · Agent: lemma-7: broken','2026-11-06T02:10:00Z')]})).merge).toBe(false)
  expect(evaluateMerge(ctx({reviewRequired:false,comments:[ready],s0:[900]})).merge).toBe(false)
  // a stale policy input cannot suppress review
  expect(evaluateMerge(ctx({reviewRequired:false,comments:[ready]})).needsReview).toBe(true)
 })
 it('a PR that needs review still needs an approval from another agent',()=>{
  const ready=c('Ready · Agent: lemma-2','2026-11-06T02:00:00Z')
  expect(evaluateMerge(ctx({reviewRequired:true,comments:[ready]})).merge).toBe(false)
  expect(evaluateMerge(ctx({reviewRequired:true,comments:[ready]})).needsReview).toBe(true)
  expect(evaluateMerge(ctx({reviewRequired:true,comments:[ready,c('Approve · Agent: lemma-7','2026-11-06T02:20:00Z')]})).merge).toBe(true)
  expect(evaluateMerge(ctx({comments:[ready]})).merge).toBe(false) // default: review required
 })
 it('legacy reviewRequired false cannot suppress the label',()=>{
  const args={authorKey:'lemma-2',comments:[c('Ready · Agent: lemma-2','2026-11-06T02:00:00Z')],headAt:Date.parse(T0),checks:{'fast-gate':'success',scope:'success'},labels:new Set<string>(),draft:false,isCi:false,sessions:{},now:Date.parse('2026-11-06T03:00:00Z')}
  expect(needsReviewWanted(args)).toBe(true)
  expect(needsReviewWanted({...args,reviewRequired:false})).toBe(true)
 })
})

describe('v2.0 fast-gate reuse',()=>{
 it('reuses only when every changed file is CURRENT.md or NEXT.md',()=>{
  expect(canReuse(['CURRENT.md'])).toBe(true)
  expect(canReuse(['CURRENT.md','NEXT.md'])).toBe(true)
  expect(canReuse(['CURRENT.md','src/a.ts'])).toBe(false)
  expect(canReuse([])).toBe(false)
 })
 it('takes the newest completed fast-gate run',()=>{
  expect(greenGate([{name:'fast-gate',status:'completed',conclusion:'failure',completed_at:'2026-11-06T01:00:00Z'},{name:'fast-gate',status:'completed',conclusion:'success',completed_at:'2026-11-06T02:00:00Z'}])).toBe(true)
  expect(greenGate([{name:'fast-gate',status:'completed',conclusion:'success',completed_at:'2026-11-06T01:00:00Z'},{name:'fast-gate',status:'completed',conclusion:'failure',completed_at:'2026-11-06T02:00:00Z'}])).toBe(false)
  expect(greenGate([])).toBe(false)
 })
 it('the PR gate skips every test job on reuse and fast-gate accepts that',()=>{
  const y=readFileSync('.github/workflows/pr-gate.yml','utf8')
  expect(y).toContain("reuse: ${{ steps.reuse.outputs.reuse || 'false' }}")
  expect(y).toContain('run: node scripts/ci/reuse.mjs')
  expect(y).toContain("if: steps.reuse.outputs.reuse != 'true'")
  for(const j of ['typecheck-lint','smoke-e2e','ui-audit']){
   const i=y.indexOf('\n  '+j+':\n'); expect(y.slice(i,i+200)).toContain("if: needs.changes.outputs.reuse != 'true'")
  }
  expect(y).toContain(`must='["changes"]'`)
  expect(y).toContain(`must='["changes","typecheck-lint","smoke-e2e","ui-audit"]'`)
 })
})

describe('merge text requires both signals',()=>{
 it('a ready, green PR without approval cannot produce a success note',()=>{
  const res=evaluateMerge(ctx({reviewRequired:false,comments:[c('Ready · Agent: lemma-2','2026-11-06T02:00:00Z')]}))
  expect(res.merge).toBe(false)
  expect(res.approval).toBeNull()
  expect(()=>mergeTexts(res,'Agent: lemma-2 · Item: N1')).toThrow('approval')
 })
 it('a reviewed production PR still names its approver',()=>{
  const res=evaluateMerge(ctx({reviewRequired:true,comments:[c('Ready · Agent: lemma-2','2026-11-06T02:00:00Z'),c('Approve · Agent: lemma-7','2026-11-06T02:20:00Z')]}))
  expect(res.merge).toBe(true)
  const t=mergeTexts(res,'Agent: lemma-2 · Item: N1')
  expect(t.commitMessage).toBe('Agent: lemma-2\nApproved by Agent: lemma-7\nMerged by CI (scripts/ci/approve.mjs).')
  expect(t.note).toBe('Merged by CI after the approval by lemma-7.')
 })
})
