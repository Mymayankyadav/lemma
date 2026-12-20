import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { generateContracts } from '../../../contracts/generate.mjs'
import manifest from '../../../contracts/manifest.json'
import schema from '../../../contracts/v3/workflow-plan.schema.json'
import fixtures from '../../../contracts/v3/workflow-plan.fixtures.json'
import { PlanError, validatePlan } from '../../../src/workflows/plan'

const Ajv = createRequire(import.meta.url)('ajv/dist/2020.js').default
const wire = new Ajv({ strict: true }).compile(schema)
const clone = (data: unknown) => JSON.parse(JSON.stringify(data))
const example = (n = 0) => clone(fixtures.valid[n])

describe('OS-L68 Plan v1 shared fixtures', () => {
  it('registers the additive v3 extension and generates TypeScript and Kotlin variants', () => {
    expect(manifest.extensions.find(item => item.protocolVersion === 3)?.schemas).toContainEqual({
      schema: 'v3/workflow-plan.schema.json', fixtures: 'v3/workflow-plan.fixtures.json',
    })
    const { ts, kotlin } = generateContracts()
    expect(ts).toContain('export interface PlanRevision')
    expect(kotlin).toContain('data class PlanRevision(')
    for (const { title } of schema.$defs.Node.oneOf) {
      expect(ts).toContain('export interface ' + title + ' {')
      expect(kotlin).toContain('data class ' + title + '(')
    }
  })

  it('round trips all four triggers and nested blocks, returning an immutable detached snapshot', () => {
    for (const value of fixtures.valid) {
      const input = clone(value)
      expect(wire(input)).toBe(true)
      const { plan } = validatePlan(input)
      expect(clone(plan)).toEqual(value)
      expect(validatePlan(clone(plan)).plan).toEqual(plan)
      expect(Object.isFrozen(plan.root.nodes[0])).toBe(true)
      expect(Object.isFrozen(plan.root.nodes)).toBe(true)
      input.root.nodes[0].node_id = 'renamed'
      expect(plan.root.nodes[0].node_id).toBe('start')
    }
  })

  it('rejects arbitrary jumps, excessive passes, new effects, unsupported versions and unbounded repeats on the wire', () => {
    for (const invalid of fixtures.invalid) {
      expect(wire(invalid)).toBe(false)
      expect(() => validatePlan(clone(invalid))).toThrow(PlanError)
    }
  })

  it.each(fixtures.semanticInvalid)('rejects $reason after decoding', ({ plan }) => {
    expect(wire(plan)).toBe(true)
    expect(() => validatePlan(clone(plan))).toThrow(PlanError)
  })

  it('rejects a cyclic draft and never reads accessor properties', () => {
    const cyclic = example(1)
    cyclic.root.nodes[1].body = cyclic.root
    expect(() => validatePlan(cyclic)).toThrow(/nested blocks/)
    let touched = false
    const draft = example()
    Object.defineProperty(draft, 'root', { enumerable: true, get() { touched = true } })
    expect(() => validatePlan(draft)).toThrow(PlanError)
    expect(touched).toBe(false)
  })
})

describe('OS-L68 lexical scopes and effects', () => {
  type Draft = ReturnType<typeof example>
  const cases: [string, (draft: Draft, nodes: Draft) => void, RegExp][] = [
    ['missing Start', (_, nodes) => nodes.shift(), /Start/],
    ['missing End', (_, nodes) => nodes.pop(), /end explicitly/],
    ['nested Start', (_, nodes) => { nodes[1].body.nodes[0] = { ...nodes[0], node_id: 'again' } }, /only valid at entry/],
    ['duplicate ID in disjoint branches', (_, nodes) => {
      nodes[1].body.nodes[1].else_block.nodes[0].node_id = 'advise'
    }, /Duplicate node/],
    ['duplicate alias', plan => plan.resources.push(plan.resources[0]), /Duplicate alias/],
    ['duplicate input', plan => plan.input_schema.push(plan.input_schema[0]), /Duplicate port/],
    ['unknown alias', (_, nodes) => { nodes[1].body.nodes[0].alias = 'other' }, /alias/],
    ['forward dependency', (_, nodes) => { nodes[1].body.nodes.reverse() }, /forward/],
    ['branch escape', (_, nodes) => { nodes[7].message.node_id = 'advise' }, /scope/],
    ['loop escape', (_, nodes) => { nodes[7].message = { kind: 'iteration', node_id: 'loop' } }, /Iteration/],
    ['input cycle', (_, nodes) => { nodes[3].inputs[0].source.node_id = 'format' }, /forward/],
    ['incompatible units', plan => { plan.input_schema[1].unit = 'minutes' }, /unit/],
    ['unary comparison with a right operand', (_, nodes) => {
      nodes[1].rule.predicate.right = { kind: 'input', port: 'again' }
    }, /one boolean/],
    ['missing operand', (_, nodes) => { delete nodes[1].body.nodes[1].predicate.right }, /operand/],
    ['mismatched feedback', (_, nodes) => { nodes[1].rule.next_left.port = 'reading' }, /Incompatible/],
    ['wrong transform result type', (_, nodes) => { nodes[3].output.value_type = 'text' }, /document/],
    ['wrong output schema', plan => { plan.output_schema[0].value_type = 'record' }, /Incompatible/],
    ['undeclared write', plan => { plan.permitted_operations = plan.permitted_operations.filter((x: string) => x !== 'write') }, /permitted/],
    ['forged effect', (_, nodes) => { nodes[6].effect = 'read' }, /Expected write/],
    ['mismatched destination', (_, nodes) => { nodes[6].alias = 'selected_tab' }, /Unmatched/],
    ['stale version', (_, nodes) => { nodes[4].expected_version++ }, /version/],
    ['missing approval', (_, nodes) => nodes.splice(5, 1), /decision/],
    ['reused approval', (_, nodes) => nodes.splice(7, 0, { ...nodes[6], node_id: 'second' }), /decision/],
    ['parallel write', (_, nodes) => { nodes[2].assignments[0].mode = 'write' }, /read_only/],
    ['dependent assignments', (_, nodes) => { nodes[2].assignments[1].inputs[0].source = nodes[3].inputs[0].source }, /forward/],
    ['unbounded join', (_, nodes) => { delete nodes[2].timeout_ms }, /Required field/],
    ['assignment beyond join', (_, nodes) => { nodes[2].assignments[0].timeout_ms = 4100 }, /join timeout/],
    ['loop past run deadline', (_, nodes) => { nodes[1].deadline_ms = 3600001 }, /deadline/],
    ['invalid zone', plan => { plan.trigger.zone = 'Not/AZone' }, /zone/],
    ['impossible latest start', plan => { plan.trigger.latest_minute = 5 }, /window/],
  ]
  it.each(cases)('rejects %s', (_, edit, message) => {
    const draft = example()
    edit(draft, draft.root.nodes)
    expect(() => validatePlan(draft)).toThrow(message)
  })

  it('preserves typed transform inputs, field names and source references', () => {
    const plan = example(1)
    const text = { value_type: 'text', unit: 'none' }
    const table = { value_type: 'table', unit: 'none' }
    const flag = { value_type: 'boolean', unit: 'none' }
    plan.input_schema = [
      { ...text, name: 'a' }, { ...text, name: 'b' }, { ...table, name: 'rows' }, { ...flag, name: 'keep' },
    ]
    const [a, b, rows, keep] = plan.input_schema.map((p: { name: string }) => ({
      ...p, source: { kind: 'input', port: p.name },
    }))
    const [start, , end] = plan.root.nodes
    const common = { kind: 'transform', effect: 'none' }
    plan.root.nodes = [
      start,
      { ...common, node_id: 'join', operation: 'combine', inputs: [a, b], output: { ...text, name: 'combined' } },
      { ...common, node_id: 'pick', operation: 'filter', inputs: [rows, keep], output: { ...table, name: 'subset' } },
      {
        ...common, node_id: 'map', operation: 'map_fields',
        inputs: [
          { ...text, name: 'title', source: { kind: 'output', node_id: 'join', port: 'combined' } },
          { ...table, name: 'values', source: { kind: 'output', node_id: 'pick', port: 'subset' } },
        ],
        output: { name: 'fields', value_type: 'record', unit: 'none' },
      },
      end,
    ]
    expect(validatePlan(plan).plan).toEqual(plan)
    plan.root.nodes[2].inputs = [rows, a]
    expect(() => validatePlan(plan)).toThrow(/boolean selection/)
  })

  it('keeps approved events and goal transitions scoped to a declared resource kind', () => {
    const plan = example(2)
    plan.resources[0].kind = 'approved_event'
    expect(() => validatePlan(plan)).toThrow(/alias/)
  })

  it('requires an explicit capture effect and denies retries for captures', () => {
    const plan = example()
    const read = plan.root.nodes[1].body.nodes[0]
    const image = { name: 'frame', value_type: 'capture', unit: 'none' }
    plan.resources[0].ports = [image]
    read.outputs = [image]
    expect(() => validatePlan(plan)).toThrow(/observation effect/)
    read.effect = 'capture'
    plan.permitted_operations.push('capture')
    expect(() => validatePlan(plan)).toThrow(/safe reads/)
  })
})

describe('OS-L68 finite paths', () => {
  it('counts each test including the exit, safe retries and both read-only calls in a join', () => {
    const { cost } = validatePlan(example())
    expect(cost).toEqual({
      steps: 19, loop_passes: 2, agent_calls: 4, read_retries: 2, reads: 4, captures: 0,
      approvals: 1, writes: 1, notifications: 1,
    })
    for (const [counter, used] of Object.entries(cost)) {
      if (!used) continue
      const plan = example()
      plan.budgets[counter] = used - 1
      expect(() => validatePlan(plan)).toThrow('$.budgets.' + counter)
    }
  })

  it('allows zero passes and checks the skipped body without charging for it', () => {
    const plan = example(1)
    plan.budgets.loop_passes = 0
    plan.budgets.steps = 3
    expect(validatePlan(plan).cost).toMatchObject({ steps: 3, loop_passes: 0 })
    plan.root.nodes[1].body.nodes[0].signal = 'page_ready'
    expect(() => validatePlan(plan)).toThrow(/alias/)
  })

  it('uses a global pass budget for nested repeats and binds only active iteration references', () => {
    const plan = example(1)
    const outer = plan.root.nodes[1]
    const inner = clone(outer)
    inner.deadline_ms = 3000
    inner.node_id = 'inner'
    inner.rule.count = inner.max_passes = 2
    outer.rule.count = outer.max_passes = 4
    outer.body.nodes = [inner]
    inner.body.nodes.push({
      kind: 'transform', node_id: 'record', effect: 'none', operation: 'map_fields',
      inputs: [{ name: 'pass', value_type: 'number', unit: 'count', source: { kind: 'iteration', node_id: 'empty' } }],
      output: { name: 'row', value_type: 'record', unit: 'none' },
    })
    expect(validatePlan(plan).cost.loop_passes).toBe(12)
    plan.budgets.loop_passes = 11
    expect(() => validatePlan(plan)).toThrow('$.budgets.loop_passes')
  })

  it('charges the more expensive branch without summing mutually exclusive costs', () => {
    const plan = example()
    const choose = plan.root.nodes[1].body.nodes[1]
    choose.else_block.nodes = [{ ...choose.then_block.nodes[0], node_id: 'alternative' }]
    expect(validatePlan(plan).cost.agent_calls).toBe(4)
  })

  it('checks operation count and date ceilings even when no steps would spend them', () => {
    for (const [name, value] of [
      ['steps', 101], ['loop_passes', 13], ['agent_calls', 5], ['read_retries', 3],
      ['repairs_per_failure', 2], ['deadline_ms', 0], ['deadline_ms', Infinity],
    ] as const) {
      const plan = example(1)
      plan.budgets[name] = value
      expect(() => validatePlan(plan)).toThrow('$.budgets.' + name)
    }
  })

  it('counts a terminal branch separately from the alternative plus suffix', () => {
    const plan = example(1)
    plan.input_schema = [{ name: 'ok', value_type: 'boolean', unit: 'none' }]
    const [start, repeat, end] = plan.root.nodes
    const wait = repeat.body.nodes[0]
    plan.root.nodes = [start, {
      node_id: 'choose', kind: 'branch', effect: 'none',
      predicate: { left: { kind: 'input', port: 'ok' }, compare: 'is_true', on_unknown: 'pause' },
      then_block: { nodes: [wait, { ...end, node_id: 'early' }] },
      else_block: { nodes: [{ ...wait, node_id: 'other' }] },
    }, end]
    plan.budgets.steps = 4
    expect(validatePlan(plan).cost.steps).toBe(4)
    plan.root.nodes.push({ ...wait, node_id: 'late' })
    expect(() => validatePlan(plan)).toThrow(/Unreachable/)
  })
})
