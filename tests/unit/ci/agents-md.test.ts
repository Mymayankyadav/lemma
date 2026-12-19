import {describe,expect,it} from 'vitest'
import {readFileSync} from 'node:fs'

const md=readFileSync('AGENTS.md','utf8')
describe('AGENTS.md v4.0 contract',()=>{
 const section=(a:string,b:string)=>md.slice(md.indexOf(a),md.indexOf(b))
 it('is version 4.0, dated, and points to the lemma-control rules',()=>{
  expect(md.split('\n')[0]).toMatch(/^# Lemma agent rules — version 4\.0 \(2026-12-04\)$/)
  expect(md).toContain('https://github.com/Mymayankyadav/lemma-control/blob/main/RULES.md')
  expect(md).toContain('It changes only through a `rules:` PR by `Mymayankyadav`.')
 })
 it('v4: no coordination section, no run-log Plan comments, no leases',()=>{
  expect(md).not.toMatch(/## Coordinated assignments|## Each run|run-log:|Plan · Agent|Result: 1\)/)
  expect(md).not.toMatch(/lease-expired|Lease until|acknowledged transfer|Owner tasks given directly/)
  expect(section('## Communication','## Safety')).toContain('No status comments; no run-log comments.')
 })
 it('v4: names, claim, Ready and the ready label',()=>{
  const names=section('## Names','## Claiming and PRs')
  expect(names).toContain('`codex-<order id>`')
  expect(names).toContain('Every commit carries the trailer `Agent: <your name>`.')
  const claim=section('## Claiming and PRs','## Stages')
  expect(claim).toContain('Opening its PR is the claim')
  expect(claim).toContain('body line 1 `Task: <ID> · Agent: <name>`')
  expect(claim).toContain('One open PR per task (`scope` enforces it).')
  expect(claim).toContain('Pushes without the `ready` label run only `scope`.')
  expect(claim).toContain('- Limits: 20 open PRs per agent, at most 20 open PRs in total.')
  expect(claim).toContain('Tasks are never split by agents.')
  const review=section('## Review and merge','## Communication')
  expect(review).toContain('add the `ready` label and comment `Ready · Head: <full 40-character lowercase sha>` with `Agent: <name>` on the next line')
  expect(review).toContain('Any push voids Ready and verdicts.')
 })
 it('v4: order-signed verdicts, 2 approvals for locked tasks, CI merges',()=>{
  const review=section('## Review and merge','## Communication')
  expect(review).toContain('First line `Approve`, `Fixed, re-review`, `Rework` or `Spec question`; second line `Order: <id> · Head: <sha> · Agent: <name>`.')
  expect(review).toContain('2 for 🔒 tasks, else 1')
  expect(review).toContain('the approver authored no commit in the PR')
  expect(review).toContain('no `hold` label')
  expect(review).toContain('CI merges. Agents never merge')
  expect(review).toContain('Additional scrutiny applies to `supabase/**`')
  expect(review).toContain('never for a merge conflict or style')
  expect(md).toContain('A flag may default on only after Harden.')
 })
 it('v1.5: migrations are additive only, with the exact escape hatch',()=>{
  const safety=md.slice(md.indexOf('## Safety'))
  expect(safety).toContain('Migrations are additive only: your PR merges straight to production.')
  expect(safety).toContain('Never edit, rename or delete an existing migration.')
  expect(safety).toContain('MIGRATION-ADDITIVE')
  expect(safety).toContain('Replaces function: <name> (reviewer verified signature and behaviour)')
 })
 it('tells agents nothing about merging, leases or the old label wait',()=>{
  expect(md).not.toMatch(/squash-merge, then|Lease until|do not wait for it/i)
  expect(md).not.toMatch(/^\s*[-\d.]+\s.*\bmerge (it|the PR)\b/im)
 })
})

// @ts-expect-error plain ESM script
import {parseNext} from '../../../scripts/ci/lib.mjs'
it('keeps cross-task holds outside removable item blocks and aligns PR feedback',()=>{
 const queue=parseNext(readFileSync('NEXT.md','utf8'))
 for(const block of queue.blocks.values()) expect(block).not.toMatch(/The coordinated roadmap items N311/)
 expect(readFileSync('scripts/ci/scope.mjs','utf8')).toContain('continue the existing PR only if your prompt or order names it')
 const feedback=readFileSync('scripts/ci/autoresolve.mjs','utf8')
 expect(feedback).not.toContain('still count')
 expect(feedback.match(/fresh Ready and independent approval/g)).toHaveLength(2)
})
