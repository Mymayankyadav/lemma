import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
// @ts-expect-error plain ESM script
import {decide,liveRuns,BATCH_MERGES,BATCH_MINUTES} from '../../../scripts/ci/main-batch.mjs'
// @ts-expect-error plain ESM script
import {botTokenViolations} from '../../../scripts/ci/lib.mjs'

const now=Date.parse('2026-12-09T08:00:00Z')
const ago=(m:number)=>new Date(now-m*60e3).toISOString()
const run=(id:number,sha:string,m:number,status='completed',conclusion:string|null='success')=>({id,head_sha:sha,created_at:ago(m),status,conclusion})

describe('main runs the full suite in batches (Owner, 9 Dec 2026)',()=>{
 it('batches 3 merges or one hour',()=>{
  expect(BATCH_MERGES).toBe(3)
  expect(BATCH_MINUTES).toBe(60)
 })
 it('waits while fewer than 3 merges landed within the hour',()=>{
  const d=decide({head:'h',runs:[run(1,'a',20)],commitsSince:2,now})
  expect(d.run).toBe(false)
  expect(d.reason).toContain('2 of 3 merges')
 })
 it('starts after 3 merges, or an hour after the last full run started',()=>{
  expect(decide({head:'h',runs:[run(1,'a',5)],commitsSince:3,now}).run).toBe(true)
  expect(decide({head:'h',runs:[run(1,'a',60)],commitsSince:1,now}).run).toBe(true)
  expect(decide({head:'h',runs:[run(1,'a',59)],commitsSince:1,now}).run).toBe(false)
 })
 it('never starts twice for the same head, whatever that run is doing',()=>{
  for(const r of [run(2,'h',1,'queued',null),run(2,'h',1,'in_progress',null),run(2,'h',90),run(2,'h',90,'completed','failure')])
   expect(decide({head:'h',runs:[r,run(1,'a',200)],commitsSince:9,mainIncidentOpen:true,headSubject:'revert #1',now}).run).toBe(false)
 })
 it('a cancelled run (replaced while pending) neither covers the head nor counts as the last run',()=>{
  expect(liveRuns([run(2,'h',1,'completed','cancelled'),run(1,'a',30)]).map((r:{id:number})=>r.id)).toEqual([1])
  expect(decide({head:'h',runs:[run(2,'h',1,'completed','cancelled'),run(1,'a',70)],commitsSince:1,now}).run).toBe(true)
 })
 it('starts at once for a revert, an incident fix, an open S0 main incident or no earlier run',()=>{
  const base={head:'h',runs:[run(1,'a',1)],commitsSince:1,now}
  expect(decide(base).run).toBe(false)
  expect(decide({...base,headSubject:'revert #2101'}).run).toBe(true)
  expect(decide({...base,headSubject:'Revert "OS-L58 x (#2100)"'}).run).toBe(true)
  expect(decide({...base,headSubject:'incident #2069 fix the sql job (#2072)'}).run).toBe(true)
  expect(decide({...base,mainIncidentOpen:true}).run).toBe(true)
  expect(decide({head:'h',runs:[],now}).run).toBe(true)
 })
})

describe('workflow wiring',()=>{
 const ci=readFileSync('.github/workflows/ci.yml','utf8')
 const batch=readFileSync('.github/workflows/main-batch.yml','utf8')
 it('ci.yml no longer starts on push to main, only on selftest/main and by dispatch',()=>{
  expect(ci).toMatch(/on:\n  push:\n    branches: \['selftest\/main'\]\n  workflow_dispatch:/)
 })
 it('main-batch.yml runs on push to main, after PR checks and on a schedule, can dispatch, and never sees a PR or the bot token',()=>{
  expect(batch).toMatch(/push:\n    branches: \[main\]/)
  expect(batch).toMatch(/workflow_run:\n    workflows: \['scope', 'PR gate'\]\n    types: \[completed\]/)
  expect(batch).toContain("if: github.ref == 'refs/heads/main'")
  expect(batch).not.toContain('github.event.workflow_run.head')
  expect(batch).toContain('schedule:')
  expect(batch).toContain('actions: write')
  expect(batch).toContain('node scripts/ci/main-batch.mjs')
  expect(batch).not.toMatch(/^\s{2}pull_request(_target)?:/m)
  expect(botTokenViolations([{name:'main-batch.yml',text:batch}])).toEqual([])
 })
 it('the revert counts dispatched full runs as green, not only push runs',()=>{
  const revert=readFileSync('scripts/ci/revert.mjs','utf8')
  expect(revert).toContain('/actions/workflows/ci.yml/runs?branch=')
  expect(revert).not.toContain('event=push')
 })
})
