import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

const gate=readFileSync('.github/workflows/pr-gate.yml','utf8')
const job=(name:string)=>{
 const start=gate.indexOf('\n  '+name+':\n')
 if(start<0)throw Error('Missing PR gate job: '+name)
 const rest=gate.slice(start+1)
 const end=rest.slice(1).search(/\n  [\w-]+:\n/)
 return end<0?rest:rest.slice(0,end+1)
}

describe('v4.3: a label-dispatched PR gate asks review-merge to evaluate the PR when fast-gate passes',()=>{
 it('runs after a green fast-gate on workflow_dispatch only, for the dispatched PR',()=>{
  const y=job('remerge')
  expect(y).toContain('needs: [fast-gate]')
  expect(y).toContain("needs.fast-gate.result == 'success'")
  expect(y).toContain("github.event_name == 'workflow_dispatch'")
  expect(y).toContain('PR: ${{ inputs.pr }}')
 })
 it('dispatches review-merge on the default branch with only actions: write',()=>{
  const y=job('remerge')
  expect(y).toMatch(/permissions:\n      actions: write\n    steps:/)
  expect(y).toContain('actions/workflows/review-merge.yml/dispatches')
  expect(y).toContain('-f ref="$DEFAULT_BRANCH"')
  expect(y).not.toContain('CI_BOT_TOKEN')
 })
})
