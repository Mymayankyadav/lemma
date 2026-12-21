import type {
  MoneyWidgetMeasureId, MoneyMeasureExclusion, MoneyMeasureStamp, MoneyMeasureUnit,
} from '../../../contracts/index.ts'
import {measures, validScope, type MeasureScope} from '../../habits/registry.ts'

export type MoneyId = MoneyWidgetMeasureId
export type MoneyScope = Omit<MeasureScope, 'measure_id' | 'unit' | 'placement' | 'purpose'> & Readonly<{
  measure_id: MoneyId
  unit: MoneyMeasureUnit
  purpose: 'widget'
  placement: 'money' | 'search' | 'goal' | 'run' | 'tutor'
}>

export function isMoneyScope(scope: MeasureScope | MoneyScope): scope is MoneyScope {
  return !!scope && scope.purpose === 'widget' &&
    ['money','search','goal','run','tutor'].includes(scope.placement) &&
    validScope({...scope, placement:'goal'}) && measures[scope.measure_id].sensitivity === 'money'
}

/** Only the trusted source adapter sees owner and scope. No ledger, account
 * identifier, source evidence or rendering instructions belong in this shape. */
export type Aggregate = Readonly<{
  owner: string
  scope: MoneyScope
  revision: string
  asOf: number
  coverage: 'complete' | 'partial' | 'stale' | 'unavailable'
  excluded?: readonly MoneyMeasureExclusion[]
  spendMinor?: number
  availableMinor?: number
  marketValueMinor?: number
  costBasisMinor?: number
  maturityMinor?: number
  recordedInterestMinor?: number
  estimateMinor?: number
  eligible?: boolean
  stockServings?: number
  personalGoalCount?: number
}>

type Block = Exclude<MoneyMeasureStamp['coverage'], 'complete'>
export type MoneyReading = {stamp: MoneyMeasureStamp; text: string} & (
  {coverage: Block} |
  {coverage: 'complete'; value: number; version: string}
)

const exclusions: readonly MoneyMeasureExclusion[] = [
  'investments','deposits','pending','transfers','reversals','unverified','unpriced','unobserved','expected_income','uncredited_interest',
]
const validTime = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 8.64e15
const revision = /^[a-zA-Z0-9_-]{1,64}$/
const integer = (n: number | undefined): n is number => Number.isSafeInteger(n)
function stamp(scope: MoneyScope, coverage: MoneyMeasureStamp['coverage'], asOf: number,
               excluded: readonly MoneyMeasureExclusion[]): MoneyMeasureStamp {
  const {measure_id,alias,unit,start_on,end_on,zone} = scope
  return Object.freeze({protocol_version:3, version:1, measure_id, alias, unit, start_on, end_on, zone,
    as_of:new Date(asOf).toISOString(), coverage,
    exclusions:Object.freeze(exclusions.filter(code => excluded.includes(code)))})
}

export function withheld(scope: MoneyScope, coverage: Block, asOf = Date.now()): MoneyReading {
  const text = coverage === 'hidden' ? 'Amount hidden' :
    coverage === 'denied' ? 'Access removed' :
    coverage === 'stale' ? 'Update the source' : 'Check inputs'
  return {stamp:stamp(scope, coverage, asOf, []), coverage, text}
}

// Keep paise exact even near the largest permitted integer. Converting a
// large minor-unit amount into a fractional Number can lose the last paisa.
function display(unit: MoneyMeasureUnit, value: number) {
  if (unit === 'count') return String(value)
  const magnitude = Math.abs(value)
  const rupees = new Intl.NumberFormat('en-IN').format(BigInt(magnitude) / 100n)
  return (value < 0 ? '-₹' : '₹') + rupees + '.' + String(magnitude % 100).padStart(2, '0')
}

function amount(id: MoneyId, a: Aggregate): number | undefined {
  switch (id) {
    case 'money.expense': return a.spendMinor
    case 'money.available': return a.availableMinor
    case 'money.portfolio': return a.marketValueMinor
    case 'money.unrealised': return integer(a.marketValueMinor) && integer(a.costBasisMinor)
      ? a.marketValueMinor - a.costBasisMinor : undefined
    case 'money.maturity': return a.maturityMinor
    case 'money.interest': return a.recordedInterestMinor
    case 'money.estimate': return a.eligible === true ? a.estimateMinor : undefined
    case 'money.stock': return a.stockServings
    case 'money.goal': return a.personalGoalCount
  }
}

/** A different owner, binding, civil range, unit or placement invalidates the
 * whole result. Missing observations never contribute a synthetic zero. */
export function project(scope: MoneyScope, owner: string, expectedRevision: string,
                        a: Aggregate | null, now = Date.now()): MoneyReading {
  if (!a) return withheld(scope, 'unavailable', now)
  if (!owner || owner !== a.owner || !isMoneyScope(a.scope) ||
      !Object.entries(scope).every(([key,value]) => a.scope[key as keyof MoneyScope] === value)) {
    return withheld(scope, 'denied', now)
  }
  if (typeof expectedRevision !== 'string' || !revision.test(expectedRevision) ||
      expectedRevision !== a.revision || !validTime(a.asOf) || a.asOf > now || a.coverage === 'stale') {
    return withheld(scope, 'stale', now)
  }
  const value = amount(scope.measure_id, a)
  if (a.coverage !== 'complete' || !integer(value) || (scope.unit === 'count' && value < 0)) {
    const missingCost = scope.measure_id === 'money.unrealised' && integer(a.marketValueMinor) && !integer(a.costBasisMinor)
    const reason = a.coverage === 'unavailable' ? 'unavailable' : 'partial'
    return {stamp:stamp(scope, reason, a.asOf, a.excluded ?? []), coverage:reason,
      text:missingCost ? 'Add cost to see this' : 'Check inputs'}
  }
  const meta = stamp(scope, 'complete', a.asOf, a.excluded ?? [])
  const figure = display(scope.unit,value)
  const omitted = meta.exclusions.length ? ' · Excludes ' + meta.exclusions.map(code=>code.replaceAll('_',' ')).join(', ') : ''
  return {stamp:meta, coverage:'complete', value, version:a.revision,
    text:figure + ' · As of ' + meta.as_of + omitted}
}

/** No owner, session, provider or account input. The examples are deliberately fictional. */
export function previewMoney(id: MoneyId) {
  if (!Object.hasOwn(measures,id) || measures[id].sensitivity !== 'money') throw Error('Unknown measure')
  // Synthetic examples from the wave 13 acceptance vectors. No source read.
  const value = {
    'money.expense':16000, 'money.available':430000, 'money.portfolio':8460000, 'money.unrealised':460000,
    'money.maturity':2500000, 'money.interest':340, 'money.estimate':340, 'money.stock':2, 'money.goal':1,
  }[id]
  const unit = measures[id].unit
  if (unit !== 'count' && unit !== 'minor_inr') throw Error('Unknown unit')
  const text = display(unit,value)
  return Object.freeze({label:'Preview', unit, value, text:'Preview · ' + text})
}
