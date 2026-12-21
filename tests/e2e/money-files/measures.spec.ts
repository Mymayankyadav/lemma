import {test,expect} from '@playwright/test'
import {build} from 'vite'
import {project,withheld,type MoneyReading,type MoneyScope} from '../../../src/data/money/measures/project'

const scope:MoneyScope={measure_id:'money.available',purpose:'widget',placement:'money',unit:'minor_inr',
  alias:'cash',start_on:'2026-12-14',end_on:'2026-12-21',window:'week',zone:'Asia/Kolkata',binding:'a'.repeat(64)}
const now=Date.parse('2026-12-20T13:00:00Z')
let browserCode:string
test.beforeAll(async()=>{
  const output=await build({configFile:false,logLevel:'silent',define:{'process.env.NODE_ENV':'"production"'},
    build:{write:false,lib:{entry:'tests/e2e/money-files/fixtures/money-canvas.tsx',formats:['iife'],name:'moneyCanvas'}}})
  const chunk=(Array.isArray(output)? output[0] : output).output.find(entry=>entry.type==='chunk')
  if (!chunk) throw Error('Missing browser entry')
  browserCode=chunk.code
})

// No separate screen. Exercise the real shared Canvas and its accessible
// projection at the browser boundary using only synthetic owner totals.
for(const [width,height] of [[390,844],[1180,820]]) for(const theme of ['light','dark'] as const) {
  test('Money chart and spoken values clear together · '+width+' '+theme,async({page})=>{
    await page.setViewportSize({width,height})
    await page.emulateMedia({colorScheme:theme})
    const total={owner:'one',scope,coverage:'complete',revision:'r1',asOf:now,availableMinor:430000,
      excluded:['investments','deposits']} as const
    await page.setContent('<meta name="color-scheme" content="light dark"><body style="font-size:200%"><main id="host"></main></body>')
    await page.addScriptTag({content:browserCode})
    const put=(reading:MoneyReading)=>page.evaluate(value=>{
      const app=window as unknown as {moneyCanvas:{render:(r:MoneyReading)=>void}}
      app.moneyCanvas.render(value)
    },reading)
    await put(project(scope,'one','r1',total,now))
    await expect(page.getByRole('figure')).toContainText('430000 paise')
    await expect(page.getByRole('status')).toContainText('430000 paise')
    await expect(page.getByRole('region')).toHaveAccessibleName(/As of .*Excludes investments, deposits/)
    await page.getByRole('button',{name:'View as table'}).click()
    await expect(page.getByRole('table')).toContainText('430000 paise')
    for(const [state,label] of [['hidden','Amount hidden'],['denied','Access removed'],['partial','Check inputs']] as const) {
      await put(withheld(scope,state,now))
      await expect(page.getByRole('status')).toHaveText(label)
      await expect(page.getByRole('figure')).toHaveCount(0)
      expect(await page.locator('body').ariaSnapshot()).not.toMatch(/430000|4,300|paise|₹/)
      await expect(page.getByRole('table')).toHaveCount(0)
      expect(await page.locator('main').innerHTML()).not.toMatch(/430000|4,300|paise|₹/)
    }
  })
}
