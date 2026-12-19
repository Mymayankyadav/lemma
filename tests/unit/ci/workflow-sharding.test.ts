import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {describe,expect,it} from 'vitest'

// FIX #573: keep the complete Playwright suite and screenshot gate required
// even as the number of stress and Graph-theme cases grows.
const readWorkflow=(name:string)=>readFileSync(resolve(process.cwd(),'.github/workflows',name+'.yml'),'utf8')
const main=readWorkflow('ci')
const pr=readWorkflow('pr-gate')
const job=(workflow:string,name:string)=>{
 const start=workflow.indexOf('\n  '+name+':\n')
 if(start<0)throw Error('Missing CI job: '+name)
 const rest=workflow.slice(start+1)
 const end=rest.slice(1).search(/\n  [\w-]+:\n/)
 return end<0?rest:rest.slice(0,end+1)
}

describe('FIX #573 full-suite CI sharding contract',()=>{
 it('keeps the original npm and SQL gates',()=>{
  expect(job(main,'check')).toContain('npm run check')
  expect(job(main,'mcp-sql')).toContain('node tests/mcp/st5.mjs')
  expect(job(main,'mcp-sql')).toContain('node tests/mcp/db5.mjs')
 })
 it('runs all Playwright tests in twelve independent shards',()=>{
  const e2e=job(main,'e2e')
  expect(e2e).toContain('name: e2e-${{ matrix.shard }}-of-12')
  expect(e2e).toContain('shard: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]')
  expect(e2e).toContain('fail-fast: false')
  expect(e2e).toMatch(/npm run e2e -- --shard=\$\{\{ matrix\.shard \}\}\/12$/m)
  expect(e2e).toContain('node scripts/v7/install-chromium.mjs')
  // The wrapper installs Playwright's pinned browser without apt first, proves it launches, and only then touches apt, bounded.
  // (`--with-deps` runs `apt-get update` up front; on a runner with unreachable mirrors that hung, kept the apt lock and failed
  // every job before the browser was downloaded.)
  const installer=readFileSync(resolve(process.cwd(),'scripts/v7/install-chromium.mjs'),'utf8')
  expect(installer).not.toContain('--with-deps')
  const download=installer.indexOf("npx(['playwright','install','chromium'])")
  const firstLaunch=installer.indexOf('if(await launches())process.exit(0);')
  const deps=installer.indexOf("npx(['playwright','install-deps','chromium'])")
  expect(download).toBeGreaterThan(0)
  expect(firstLaunch).toBeGreaterThan(download)
  expect(deps).toBeGreaterThan(firstLaunch)
  expect(installer).toContain("process.kill(-child.pid,'SIGKILL')")
  expect(installer).toContain("join(packageRoot,'browsers.json')")
  expect(installer).toContain('storage.googleapis.com/chrome-for-testing-public/${descriptor.browserVersion}')
  expect(installer).toContain("throw Error('Downloaded Chromium version does not match the lockfile')")
  expect(installer).toContain("throw Error('Chromium cannot launch after installation')")
  expect(e2e).not.toMatch(/--grep(?:-invert)?\b|--ignore-snapshots|--only-changed|--max-failures/)
 })
 it('fails closed if any shard is absent and validates all screenshot envelopes',()=>{
  const e2e=job(main,'e2e')
  const qa=job(main,'qa3-screens')
  expect(e2e).toContain('test -s "$CI_JUNIT_DIR/e2e-$CI_JUNIT_NAME.xml"')
  expect(e2e).toMatch(/name: junit-e2e-.*\n +path: junit\/\n +if-no-files-found: error/)
  expect(e2e).toMatch(/name: playwright-report-shard-.*\n +path: playwright-report\/\n +if-no-files-found: error/)
  expect(e2e).toMatch(/if: always\(\)\n +with:\n +name: screens-shard-.*\n +path: test-results\/screens\/\n(?: +#[^\n]*\n)* +if-no-files-found: ignore/)
  // Incident 1932: a shard that holds no screenshot test must not fail on its screenshot upload; the JUnit and report uploads stay fail-closed
  expect(e2e.match(/name: screens-shard-/g)).toHaveLength(1)
  expect(e2e.slice(e2e.indexOf('name: screens-shard-'))).not.toContain('if-no-files-found: error')
  expect(job(main,'revert')).toMatch(/needs: \[[^\n]*\be2e\b/)
  expect(qa).toContain('needs: e2e')
  // the whole-run screenshot check is untouched: it still downloads every shard's screenshots and validates all of them
  expect(qa).toContain('pattern: screens-shard-*')
  expect(qa).toContain('merge-multiple: true')
  expect(qa).toContain('npx tsx scripts/qa3-screens.ts')
  expect(qa).toContain('name: screens')
  expect(qa).not.toMatch(/^    if:\s*always\(\)/m)
 })
})

describe('PR gate Playwright sharding contract',()=>{
 it('splits the full selection into sixteen shards and the affected selection into four (all of them, or one audit shard)',()=>{
  const changes=job(pr,'changes')
  const e2e=job(pr,'e2e-affected')
  expect(changes).toContain("steps.reuse.outputs.reuse != 'true' && (steps.aff.outputs.all == 'true' || (steps.aff.outputs.e2e_count || '0') != '0')")
  // Owner, 9 Dec 2026: scripts/ci/e2e-plan.mjs picks every shard or one audit shard (tests/unit/ci/guard-e2e-claims.test.ts)
  expect(changes).toContain('run: node scripts/ci/e2e-plan.mjs')
  expect(changes).toContain("e2e_shards: ${{ steps.plan.outputs.shards || '[1,2,3,4]' }}")
  expect(e2e).toContain("if: needs.changes.outputs.e2e_selected == 'true'")
  expect(e2e).toContain('name: e2e-affected-${{ matrix.shard }}-of-${{ needs.changes.outputs.e2e_total }}')
  expect(e2e).toContain('fail-fast: false')
  expect(e2e).toContain('fromJSON(needs.changes.outputs.e2e_shards)')
  expect(e2e).toContain('FILES: ${{ needs.changes.outputs.e2e }}')
  expect(e2e).toContain('npm run e2e -- $FILES --shard=${{ matrix.shard }}/${{ needs.changes.outputs.e2e_total }} --pass-with-no-tests')
 })

 it('requires the selected matrix and its per-shard JUnit reports',()=>{
  const e2e=job(pr,'e2e-affected')
  const gate=job(pr,'fast-gate')
  expect(e2e).toContain('report="$CI_JUNIT_DIR/e2e-$CI_JUNIT_NAME.xml"')
  expect(e2e).toContain('if [ ! -s "$report" ]; then')
  expect(e2e).toMatch(/name: junit-e2e-affected-.*\n +path: junit\/\n +if-no-files-found: error/)
  expect(gate).toMatch(/needs: \[[^\n]*\be2e-affected\b/)
  expect(gate).toContain("jq -r '.changes.outputs.e2e_selected'")
  expect(gate).toContain(`true) must=$(jq -c '. + ["e2e-affected"]'`)
  expect(gate).toContain('::error::Missing or invalid E2E selection output')
  expect(gate).toContain('($must - keys)[]')
 })
})
