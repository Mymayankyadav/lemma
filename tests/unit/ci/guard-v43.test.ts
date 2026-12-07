import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
// @ts-expect-error plain ESM script
import {waitingPrNumbers} from '../../../scripts/ci/approve.mjs'

const workflow=readFileSync('.github/workflows/review-merge.yml','utf8')
const approve=readFileSync('scripts/ci/approve.mjs','utf8')

describe('v4.3: approved board PRs are re-evaluated when an S0 freeze lifts',()=>{
 it('merges the needs-review and ready listings into one list of open PRs, oldest first, without repeats',()=>{
  const needsReview=[{number:30,pull_request:{}},{number:7,pull_request:{}}]
  const ready=[{number:2016,pull_request:{}},{number:30,pull_request:{}},{number:12}]
  expect(waitingPrNumbers(needsReview,ready)).toEqual([7,30,2016])
  expect(waitingPrNumbers([],ready)).toEqual([30,2016])
  expect(waitingPrNumbers(undefined,undefined)).toEqual([])
 })
 it('the all-open sweep lists ready PRs as well as needs-review PRs',()=>{
  expect(approve).toContain("labels=needs-review")
  expect(approve).toContain("labels=ready")
  expect(approve).toMatch(/ALL_OPEN === '1'\) return allWaiting\(\)/)
 })
 it('merging an incident fix that closes its issue re-evaluates every other waiting PR in the same run',()=>{
  expect(approve).toContain('res.liftedFreeze = true')
  const main=approve.slice(approve.indexOf('async function main()'))
  expect(main).toMatch(/if \(lifted\) \{\s*for \(const n of \(await allWaiting\(\)\)\.filter\(\(x\) => !done\.has\(x\)\)\)/)
 })
 it('review-merge sweeps on a schedule with ALL_OPEN, in its own concurrency group',()=>{
  expect(workflow).toMatch(/\n  schedule:\n    - cron: '[^']+'\n/)
  expect(workflow).toContain("ALL_OPEN: ${{ github.event_name == 'schedule' && '1' || '' }}")
  expect(workflow).toContain("|| 'sweep' }}")
 })
})
