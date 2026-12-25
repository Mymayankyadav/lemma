import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {describe,expect,it} from 'vitest'

// A function the app calls is unusable unless the production release deploys it:
// the release ships only the functions it names. Each step waits for its source on main.
const workflow=readFileSync(resolve(process.cwd(),'.github/workflows/supabase.yml'),'utf8')
const names=['line-wake','free-scan','reader-content']
const step=(name:string)=>{
 const start=workflow.indexOf('      - name: '+name+'\n')
 if(start<0)throw Error('Missing release step: '+name)
 const next=workflow.indexOf('\n      - name: ',start+1)
 return workflow.slice(start,next<0?undefined:next)
}
describe('release path of line-wake, free-scan and reader-content',()=>{
 it.each(names)('deploys %s only after credentials and its source are present',name=>{
  const deployment=step('Deploy '+name+' function')
  expect(deployment).toContain("if: steps.credentials.outputs.ready == 'true'")
  expect(deployment).toContain('if [[ -f supabase/functions/'+name+'/index.ts ]]; then')
  expect(deployment).toContain('supabase functions deploy '+name+' --no-verify-jwt')
  expect(deployment).not.toContain('SUPABASE_SERVICE_ROLE_KEY')
 })
 it.each(names)('keeps migrations before %s and the existing MCP smoke after',name=>{
  const migration=workflow.indexOf('      - name: Apply migrations\n')
  const deployment=workflow.indexOf('      - name: Deploy '+name+' function\n')
  const smoke=workflow.indexOf('      - name: Verify deployed MCP endpoint\n')
  expect(migration).toBeGreaterThan(-1)
  expect(deployment).toBeGreaterThan(migration)
  expect(smoke).toBeGreaterThan(deployment)
 })
})
