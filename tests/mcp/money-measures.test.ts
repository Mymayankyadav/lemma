import {isMoneyScope, previewMoney, project, type MoneyScope} from '../../src/data/money/measures/project.ts'

const scope: MoneyScope = {alias:'cash',measure_id:'money.available',unit:'minor_inr',purpose:'widget',
  placement:'money',binding:'f'.repeat(64),zone:'Asia/Kolkata',window:'week',start_on:'2026-12-14',end_on:'2026-12-21'}
const now=Date.parse('2026-12-20T18:00:00Z')
function assert(ok:unknown,label:string) { if(!ok) throw Error(label) }
Deno.test('separate placement and exact alias, unit, scope and owner',()=>{
  const total = {owner:'owner',scope,coverage:'complete',revision:'one',asOf:now,availableMinor:430000} as const
  assert(isMoneyScope(scope),'canonical scope')
  for(const bad of [{native:'handle'},{unit:'count'},{purpose:'goal'},{zone:'not-a-zone'},{alias:'not allowed'},
    {binding:'short'},{start_on:'2026-12-13'}]){
    assert(!isMoneyScope({...scope,...bad} as MoneyScope),'invalid scope')
  }
  for(const changed of [{owner:'other'},{scope:{...scope,placement:'search' as const}},
    {scope:{...scope,binding:'a'.repeat(64)}},{revision:'two'}]){
    const reading = project(scope,'owner','one',{...total,...changed},now)
    assert(!('value' in reading) && !JSON.stringify(reading).includes('430000'),'stale projection')
  }
})
Deno.test('aggregate-only representation and fictional preview',()=>{
  const privateTotal = {owner:'first',scope,coverage:'complete',revision:'one',asOf:now,availableMinor:430000,
    native:'handle',entry:'evidence',session:'private',credentials:'session'}
  const value=project(scope,'first','one',privateTotal as Parameters<typeof project>[3],now)
  assert(value.coverage==='complete' && value.value===430000,'owner total')
  assert(!/private|handle|entry|session|credentials|first|evidence|binding/.test(JSON.stringify(value)),'opaque source')
  assert(previewMoney('money.available').label==='Preview' && previewMoney('money.expense').value===16000,'fictional preview')
})
