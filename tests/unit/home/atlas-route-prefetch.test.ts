// @vitest-environment node
import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

describe('FIX-507c Atlas route-aware prefetch',()=>{
 it('loads alternate-shell pages on demand and exercises every direct-route entry',()=>{
  const routes=readFileSync('src/app/routes.tsx','utf8')
  // FIX #507c recorded 33 direct-navigation failures when a previous lazy
  // split had no cold-route coverage. FIX #632 now pairs a smaller entry
  // with an actual extreme cold-navigation browser test of every route.
  for(const feature of ['home','projects','atlas']){
   expect(routes).toContain(`createLazyModule(()=>import('../features/${feature}/Page'))`)
   expect(routes).not.toContain(`from '../features/${feature}/Page'`)
  }
  const split=routes.match(/createLazyModule\(\(\)=>import\('\.\.\/features\/.+?\/Page'\)\)/g)??[]
  expect(split).toHaveLength(20)
  const browser=readFileSync('tests/e2e/fix-632-direct-routes.spec.ts','utf8')
  expect(browser).toContain('QA3_ROUTES')
  expect(browser).toContain('demo=extreme')
  expect(browser).toContain('readiness.landmark')
  expect(browser).toContain('toHaveCount(0')
  const life=readFileSync('tests/e2e/life-collections-memory.spec.ts','utf8')
  expect(life).toContain("'/life/web', heading: 'Life · Web'")
  expect(life).toContain("'/life/memory', heading: 'Life · Memory'")
  expect(life).toContain('demo=extreme')
 })
 it('prefetches Atlas data only on demo Paths, not live Paths or Today',()=>{
  const projects=readFileSync('src/features/projects/Page.tsx','utf8')
  const section=projects.slice(projects.indexOf('export default function Page(){'))
  expect(section).toContain("if(getMode()!=='demo')return")
  expect(section).toContain("import('../atlas/Page')")
  expect(section).toContain('prefetchAtlasForPaths(queryClient')
  // A full extreme Atlas query on Paths mount stalls the first route paint.
  // Trigger the same deduplicated prefetch only on genuine Atlas intent.
  for(const handler of ['onPointerEnter','onPointerDown','onFocus'])
   expect(section).toContain(handler+'={warmAtlas}')
  expect(section).not.toMatch(/useEffect\(\(\)=>\{\s*if\(getMode\(\)!=='demo'\)return/)
  const today=readFileSync('src/features/home/Page.tsx','utf8')
  expect(today).not.toContain("import('../atlas/Page')")
 })
})
