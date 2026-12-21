import { measures, validAlias } from '../habits/registry.ts'
import { LIMITS, tooLarge, type CalculationRequest, type CalculationResult, type InputType,
  type Scalar } from '../../widgets/calculation/types.ts'
import { parse, record, unit, validateScalar } from '../../widgets/calculation/validation.ts'

export type WidgetSlot = { placement: 'goal' | 'run' | 'tutor' | 'search.result' | 'money.widget', slot: string }
export type WidgetRef = { id: string, revision: number, digest: string }
type WidgetInput = InputType & {
  alias: string
  source: keyof typeof measures | 'goal.summary' | 'run.summary' | 'tutor.parameter' | 'study.week'
  field: string
}
type Sample = 'zero' | 'boundary' | 'missing'
type Fixture = { sample: Sample, expect: Scalar | Scalar[] }
export type WidgetPackage = {
  id: string
  revision: number
  host_version: number
  manifest: {
    title: string
    purpose: 'compare' | 'summary' | 'explore'
    history_days: number
    placements: WidgetSlot[]
  }
  inputs: WidgetInput[]
  calculation: string
  layout: string
  fixtures: Fixture[]
  output: InputType & { field: string }
}
export type TestedPackage = WidgetRef & {
  artifact: WidgetPackage
  source: string
  passed: number
  sample: Scalar[]
}
export const HOST_VERSION = 1
export type FixtureRunner = (request: CalculationRequest) => Promise<CalculationResult>
const slotPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid widget package')
}
export function validSlot(slot: WidgetSlot) {
  return slot && ['goal','run','tutor','search.result','money.widget'].includes(slot.placement) &&
    typeof slot.slot === 'string' && slotPattern.test(slot.slot)
}
function declaration(type: InputType) {
  unit(type.unit)
  check((type.shape === 'scalar' || type.shape === 'series') && typeof type.nullable === 'boolean')
}
function alias(value: string) {
  return validAlias(value) && !Object.hasOwn(Object.prototype,value) && value !== 'prototype'
}
const stringify = (value: unknown) => JSON.stringify(value)
export async function packageDigest(source: string) {
  const bytes = new TextEncoder().encode(source)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2,'0')).join('')
}

/** The package renderer receives one declared result column, never raw inputs.
 * The edge checks the tree before recording a proposal. Review also runs the
 * actual renderer reader against each synthetic projection. */
function layout(source: string, output: WidgetPackage['output']) {
  const view = record(parse(source,true), ['version','root'])
  check(view.version === 1)
  let nodes = 0
  function node(raw: unknown, depth: number) {
    check(depth <= 8 && ++nodes <= 40)
    const item = record(raw)
    if (item.kind === 'column') {
      record(item,['kind','children'])
      check(Array.isArray(item.children) && item.children.length > 0)
      for (const child of item.children) node(child,depth+1)
    } else if (item.kind === 'text' || item.kind === 'plot') {
      record(item,['kind','field'])
      check(item.field === output.field && (item.kind !== 'plot' || !['boolean','text'].includes(output.unit)))
    } else {
      record(item,['kind'])
      check(item.kind === 'table' || item.kind === 'slider' || item.kind === 'stepper')
    }
  }
  node(view.root,1)
}

export function readPackage(source: string): WidgetPackage {
  const parsed = parse(source,true)
  record(parsed,['id','revision','host_version','manifest','inputs','calculation','layout','fixtures','output'])
  const value = parsed as WidgetPackage
  check(alias(value.id) && Number.isSafeInteger(value.revision) && value.revision > 0 && value.revision < 2147483648 &&
    value.host_version === HOST_VERSION)
  const { manifest, inputs, fixtures, output } = value
  record(manifest,['title','purpose','history_days','placements'])
  check(typeof manifest.title === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ,()_-]{0,79}$/u.test(manifest.title))
  check(['summary','compare','explore'].includes(manifest.purpose) && Number.isInteger(manifest.history_days) &&
    manifest.history_days > 0 && manifest.history_days <= 31)
  check(Array.isArray(manifest.placements) && manifest.placements.length > 0 && manifest.placements.length <= 8)
  const slots = new Set<string>()
  for (const slot of manifest.placements) {
    record(slot,['placement','slot'])
    check(validSlot(slot))
    const key = slot.placement + '/' + slot.slot
    check(!slots.has(key))
    slots.add(key)
  }
  record(output,['field','shape','unit','nullable'])
  declaration(output)
  check(alias(output.field))
  layout(value.layout,output)
  check(Array.isArray(inputs) && inputs.length > 0 && inputs.length <= 16)
  const program = record(parse(value.calculation,true),['version','inputs','expression'])
  const declarations = record(program.inputs)
  check(Object.keys(declarations).length === inputs.length)
  const seen = new Set<string>()
  for (const input of inputs) {
    record(input,['alias','source','field','shape','unit','nullable'])
    declaration(input)
    check(typeof input.source === 'string' && alias(input.alias) && alias(input.field) && !seen.has(input.alias) && Object.hasOwn(declarations,input.alias))
    seen.add(input.alias)
    const type = record(declarations[input.alias],['unit','shape','nullable'])
    check(type.shape === input.shape && type.unit === input.unit && type.nullable === input.nullable)
    if (input.source === 'study.week') {
      // Search may present the existing weekly aggregate. A package cannot
      // request entries or rewrite the approved day/subject partition.
      check(inputs.length===1 && input.field==='minutes_by_subject' && input.unit==='minutes' &&
        input.shape==='series' && output.shape==='series' && output.unit==='minutes' &&
        manifest.history_days===7 && manifest.placements.every(s=>s.placement==='search.result' && s.slot==='study.week'))
      const expression=record(program.expression,['op','name'])
      check(expression.op==='read' && expression.name===input.alias)
    } else if (input.source === 'goal.summary' || input.source === 'run.summary' || input.source === 'tutor.parameter') {
      check(input.source !== 'tutor.parameter' || manifest.placements.every(s => s.placement === 'tutor'))
    } else {
      check(Object.hasOwn(measures,input.source) && input.unit === measures[input.source].unit &&
        input.field === measures[input.source].aggregation)
    }
  }
  check(Array.isArray(fixtures) && fixtures.length > 0 && fixtures.length <= 3)
  const cases = new Set<string>()
  for (const test of fixtures) {
    record(test,['sample','expect'])
    check(['zero','boundary','missing'].includes(test.sample) && !cases.has(test.sample))
    cases.add(test.sample)
    const values = Array.isArray(test.expect) ? test.expect : [test.expect]
    check(Array.isArray(test.expect) === (output.shape === 'series') && values.length <= 3)
    for (const part of values) validateScalar(part,output.unit,output.nullable)
  }
  return value
}

// The agent can choose an example by name. No owner bindings, copied rows or
// source resolver are accepted by either test runner.
function examples(inputs: WidgetInput[], sample: Sample) {
  const bindings = Object.create(null)
  for (const input of inputs) {
    const offset = input.unit === 'minor_inr' ? 20000 : 2
    const item = (n: number): Scalar => {
      if (sample === 'missing' && input.nullable && n === 0) return null
      const v = sample === 'zero' ? 0 : offset+n
      return input.unit === 'boolean' ? v > offset : input.unit === 'text' ? 'Sample '+v : v
    }
    bindings[input.alias] = {unit:input.unit,value:input.shape === 'series' ? [-1,0,1].map(item) : item(0)}
  }
  return stringify(bindings)
}

export async function testPackage(source: string, run: FixtureRunner): Promise<TestedPackage> {
  const artifact = readPackage(source)
  const { id, revision, calculation, inputs, output, fixtures } = artifact
  let sample: Scalar[] = []
  for (const test of fixtures) {
    const result = await run({source:calculation,bindings:examples(inputs,test.sample)})
    check(result.ok && result.type.shape === output.shape && result.type.unit === output.unit &&
      result.type.nullable === output.nullable && stringify(result.value) === stringify(test.expect))
    if (!sample.length) sample = Array.isArray(test.expect) ? [...test.expect] : [test.expect]
  }
  check(sample.length && !tooLarge(stringify(sample),LIMITS.outputBytes))
  return {id,revision,digest:await packageDigest(source),artifact,source,passed:fixtures.length,sample}
}

export function comparePackages(before: WidgetPackage, after: WidgetPackage) {
  check(before.id === after.id)
  const fields = ['host_version','inputs','calculation','layout','fixtures','output'] as const
  const meta = ['title','purpose','history_days','placements'] as const
  const changed = [
    ...fields.filter(key=>stringify(before[key]) !== stringify(after[key])),
    ...meta.filter(key=>stringify(before.manifest[key]) !== stringify(after.manifest[key])),
  ]
  const wider = after.manifest.history_days > before.manifest.history_days ||
    after.manifest.purpose !== before.manifest.purpose ||
    after.manifest.placements.some(s=>!before.manifest.placements.some(t=>t.placement===s.placement && t.slot===s.slot)) ||
    after.inputs.some(i=>!before.inputs.some(b=>i.alias===b.alias && i.field===b.field && i.source===b.source &&
      i.shape===b.shape && i.unit===b.unit && i.nullable===b.nullable))
  return {changed,wider}
}
