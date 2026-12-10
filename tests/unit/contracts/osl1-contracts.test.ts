import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lifeTools } from '../../../supabase/functions/mcp/life-profile'
import { matchesInput } from '../../../supabase/functions/mcp/life-schema'
import { generateContracts } from '../../../contracts/generate.mjs'
import type { BrowserActInput, BrowserDocumentProjection, BrowserNavigate } from '../../../src/contracts'

const require = createRequire(import.meta.url)
// Ajv 8.20 is already present in the repository lockfile. No consumer needs it.
const Ajv2020 = require('ajv/dist/2020.js').default
const contracts = resolve('contracts')
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
type SchemaEntry = { schema: string; fixtures: string; result?: string }
const manifest = readJson(join(contracts, 'manifest.json')) as {
  protocolVersion: number
  schemas: SchemaEntry[]
  extensions: { protocolVersion: number; schemas: SchemaEntry[] }[]
}
const entries = [...manifest.schemas, ...manifest.extensions.flatMap(extension => extension.schemas)]

function temporary(test: (path: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'lemma-osl1-test-'))
  try {
    test(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

describe('OS-L1 contracts', () => {
  const validator = new Ajv2020({ strict: true })
  validator.addFormat('date', (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false
    const instant = new Date(value + 'T00:00:00Z')
    return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0,10) === value
  })
  validator.addFormat('date-time', (value: string) => {
    const date = new Date(value)
    return Number.isFinite(date.getTime()) && date.toISOString().replace('.000Z', 'Z') === value
  })
  const contractsByEntry = entries.map(entry => ({
    ...entry,
    schemaDoc: readJson(join(contracts, entry.schema)),
    examples: readJson(join(contracts, entry.fixtures)),
  }))
  for (const { schemaDoc } of contractsByEntry) validator.addSchema(schemaDoc)

  function checkFixtures(reference: string, valid: unknown[], invalid: unknown[]) {
    const check = validator.getSchema(reference)
    expect(check).toBeDefined()
    expect(valid.length).toBeGreaterThan(0)
    expect(invalid.length).toBeGreaterThan(0)
    for (const [index, example] of valid.entries()) {
      expect(check(example), `Valid example ${index} of ${reference}: ${JSON.stringify(check.errors)}`).toBe(true)
    }
    for (const [index, example] of invalid.entries()) {
      expect(check(example), `Invalid example ${index} of ${reference}`).toBe(false)
    }
  }

  for (const entry of contractsByEntry) {
    it(`validates ${entry.schema} and its fixtures`, () => {
      const id = entry.schemaDoc.$id as string
      checkFixtures(id, entry.examples.valid, entry.examples.invalid)
      if (entry.result) checkFixtures(id + entry.result, entry.examples.validResults, entry.examples.invalidResults)
    })
  }

  const currentRequests = [
    ['life-get', lifeTools.life_get.inputSchema, [
      { handle: 'memory:abcdef' }, { handle: 'capture:abcdEF12', part: 'body' },
      { kind: 'memory', item_ref: 'abcdef' }, { handle: 'memory:abcdef', part: 'unknown' },
    ]],
    ['life-context', lifeTools.life_context.inputSchema, [
      { sections: ['today', 'money'], date: '2024-02-29' }, {}, { sections: ['agenda'] },
      { sections: ['today', 'today'] }, { date: '2025-02-29' }, { date: '0000-01-01' },
    ]],
    ['access', lifeTools.access.inputSchema, [
      { op: 'status' }, { op: 'stop' },
      { op: 'request', kind: 'lookup', sources: ['calendar'], purpose: 'Find meetings' },
      { op: 'request', kind: 'watch', task: 'Read' }, { kind: 'status' },
    ]],
    ['lookup', lifeTools.lookup.inputSchema, [
      { source: 'calendar', action: 'find', args: { day: 'tomorrow' }, page: 2 },
      { source: 'calendar', action: 'find', page: 4 }, { kind: 'calendar', query: 'work' },
    ]],
    ['propose', lifeTools.propose.inputSchema, [
      { kind: 'task', payload: { title: 'Read' }, reason: 'Prepare' },
      { kind: 'task', payload: [], reason: 'Prepare' },
      { proposal: { kind: 'create_task', title: 'Read' }, idempotency_key: 'local-key' },
    ]],
  ] as const

  for (const [name, schema, requests] of currentRequests) {
    it(`publishes current ${name} requests alongside the released v1 contract`, () => {
      const versions = contractsByEntry.filter(entry => entry.schema.endsWith('/' + name + '.schema.json'))
      expect(versions.some(entry => entry.schema.startsWith('v1/'))).toBe(true)
      const current = versions.at(-1)!
      const validate = validator.getSchema(current.schemaDoc.$id)
      for (const request of requests) {
        expect(validate(request), JSON.stringify(request)).toBe(matchesInput(schema, request))
      }
      for (const sample of current.examples.valid) expect(matchesInput(schema, sample)).toBe(true)
      for (const sample of current.examples.invalid) expect(matchesInput(schema, sample)).toBe(false)
      expect(() => generateContracts()).not.toThrow()
    })
  }

  it('matches both secure-fill kinds across tool and phone contracts', () => {
    const step = contractsByEntry.find(entry => entry.schema === 'v2/browser-step.schema.json')!
    const legacy = contractsByEntry.find(entry => entry.schema === 'v1/browser-step.schema.json')!
    const phone = step.schemaDoc.$id + '#/$defs/PhoneStep'
    checkFixtures(phone, step.examples.validPhoneSteps, step.examples.invalidPhoneSteps)
    expect(step.examples.valid.map(({ secure_fill }: { secure_fill: { kind: string } }) => secure_fill.kind))
      .toEqual(['code', 'password'])
    expect(step.examples.validPhoneSteps.map(({ fill_kind }: { fill_kind: string }) => fill_kind))
      .toEqual(['code', 'password'])
    for (const example of [...step.examples.valid, ...step.examples.validPhoneSteps]) {
      expect(validator.getSchema(legacy.schemaDoc.$id)(example)).toBe(false)
    }
  })

  it('allows only a status and position for each new browser safety result', () => {
    const result = contractsByEntry.find(entry => entry.schema === 'v2/browser-step-result.schema.json')!
    const common = contractsByEntry.find(entry => entry.schema === 'v1/common.schema.json')!
    const check = validator.getSchema(result.schemaDoc.$id)
    const checkWaiting = validator.getSchema(result.schemaDoc.$id + '#/$defs/WaitingReason')
    const checkLegacy = validator.getSchema(common.schemaDoc.$id + '#/$defs/BrowserStepOutcome')
    const examples = result.examples.valid as { outcome: string; step_index: number }[]
    expect(examples.map(example => example.outcome)).toEqual([
      'passkey_required', 'code_waiting', 'your_turn_payment', 'filled', 'declined', 'expired',
    ])
    expect(examples.filter(example => checkWaiting(example.outcome)).map(example => example.outcome))
      .toEqual(['passkey_required', 'code_waiting', 'your_turn_payment'])
    for (const example of examples) {
      expect(checkLegacy(example)).toBe(false)
      expect(check(example)).toBe(true)
      for (const field of ['value', 'password', 'code', 'pin', 'text', 'details', 'request_ref', 'audit']) {
        expect(check({ ...example, [field]: 'fixture-secret' }), `${example.outcome}.${field}`).toBe(false)
      }
    }
  })

  it('validates owner audit events with bounded origins and separate passkey evidence', () => {
    const result = contractsByEntry.find(entry => entry.schema === 'v2/browser-step-result.schema.json')!
    const id = result.schemaDoc.$id as string
    const { validAudit, validFullAuditBatch, invalidAudit } = result.examples
    checkFixtures(id + '#/$defs/Audit', validAudit, invalidAudit)
    expect(validAudit.map(({ event }: { event: string }) => event))
      .toEqual(['code_filled', 'password_filled', 'approved_with_passkey'])
    const checkAudits = validator.getSchema(id + '#/$defs/AuditRecords')
    expect(checkAudits(validAudit)).toBe(true)
    expect(validFullAuditBatch).toHaveLength(10)
    expect(checkAudits(validFullAuditBatch)).toBe(true)
    expect(checkAudits([])).toBe(false)
    expect(checkAudits([...validFullAuditBatch, validFullAuditBatch[0]])).toBe(false)
    for (const row of invalidAudit) expect(checkAudits([row])).toBe(false)
  })

  it('validates the value-free phone hand-over and separate owner completion', () => {
    const result = contractsByEntry.find(entry => entry.schema === 'v2/browser-step-result.schema.json')!
    const id = result.schemaDoc.$id as string
    const { validPaymentHandovers, invalidPaymentHandovers, validPaymentCompletions, invalidPaymentCompletions } = result.examples
    checkFixtures(id + '#/$defs/PaymentHandover', validPaymentHandovers, invalidPaymentHandovers)
    checkFixtures(id + '#/$defs/PaymentCompletion', validPaymentCompletions, invalidPaymentCompletions)
  })

  it('preserves tab operation and receipt shapes across browser and device v2 paths', () => {
    const browser = contractsByEntry.find(entry => entry.schema === 'v2/browser-tab-act.schema.json')!
    const device = contractsByEntry.find(entry => entry.schema === 'v2/device-tab-command.schema.json')!
    const legacyAct = contractsByEntry.find(entry => entry.schema === 'v1/browser-act.schema.json')!
    const legacyRead = contractsByEntry.find(entry => entry.schema === 'v1/browser-read.schema.json')!
    const legacyCommand = contractsByEntry.find(entry => entry.schema === 'v1/device-command.schema.json')!
    const legacyResult = contractsByEntry.find(entry => entry.schema === 'v1/device-result.schema.json')!
    const checkBrowser = validator.getSchema(browser.schemaDoc.$id)
    const checkDevice = validator.getSchema(device.schemaDoc.$id)
    const checkDeviceResult = validator.getSchema(device.schemaDoc.$id + device.result)
    const checkBrowserResult = validator.getSchema(browser.schemaDoc.$id + browser.result)
    const roundTrip = (value: unknown) => JSON.parse(JSON.stringify(value))

    const { args: _args, ...requestEnvelope } = device.examples.valid[0]
    for (const [expected, examples] of [[true, browser.examples.valid], [false, browser.examples.invalid]] as const) {
      for (const example of examples) {
        expect(checkBrowser(roundTrip(example))).toBe(expected)
        expect(checkDevice(roundTrip({ ...requestEnvelope, ...example }))).toBe(expected)
      }
    }

    const { result: _result, ...resultEnvelope } = device.examples.validResults[0]
    for (const [expected, examples] of [
      [true, browser.examples.validResults], [false, browser.examples.invalidResults],
    ] as const) {
      for (const example of examples) {
        expect(checkBrowserResult(roundTrip(example))).toBe(expected)
        expect(checkDeviceResult(roundTrip({ ...resultEnvelope, ...example }))).toBe(expected)
      }
    }

    const requests = browser.examples.valid
    expect(requests.map((request: typeof requests[number]) => request.args.operation.kind))
      .toEqual(['open_tab', 'select_tab', 'close_tab', 'select_tab'])
    expect(requests[1].args.operation.tab_ref).not.toBe(requests[3].args.operation.tab_ref)
    expect(browser.examples.validResults[3].result).toEqual({
      outcome: 'done',
      receipt: { kind: 'already_selected', tab_ref: requests[3].args.operation.tab_ref },
    })

    const legacyActRequest = legacyAct.examples.valid[0]
    const legacyDeviceAct = legacyCommand.examples.valid.find((row: { kind: string }) => row.kind === 'act')
    const legacyBrowserTabs = { kind: 'tabs', session_id: legacyActRequest.session_id }
    const legacyDeviceTabs = { ...legacyDeviceAct, kind: 'tabs', args: {} }
    expect(validator.getSchema(legacyRead.schemaDoc.$id)(legacyBrowserTabs)).toBe(true)
    expect(validator.getSchema(legacyCommand.schemaDoc.$id)(legacyDeviceTabs)).toBe(true)
    for (const request of requests) {
      const { operation } = request.args
      expect(validator.getSchema(legacyAct.schemaDoc.$id)({ ...legacyActRequest, steps: [operation] })).toBe(false)
      expect(validator.getSchema(legacyCommand.schemaDoc.$id)({
        ...legacyDeviceAct, args: { ...legacyDeviceAct.args, steps: [operation] },
      })).toBe(false)
      expect(validator.getSchema(legacyRead.schemaDoc.$id)({ ...legacyBrowserTabs, operation })).toBe(false)
      expect(validator.getSchema(legacyCommand.schemaDoc.$id)({ ...legacyDeviceTabs, args: { operation } })).toBe(false)
      expect(validator.getSchema(legacyCommand.schemaDoc.$id)({ ...requestEnvelope, ...request })).toBe(false)
    }
    expect(checkBrowser(legacyActRequest)).toBe(false)
    expect(checkDevice(legacyDeviceAct)).toBe(false)
    expect(checkDeviceResult(legacyResult.examples.valid[0])).toBe(false)
    expect(validator.getSchema(legacyResult.schemaDoc.$id)(device.examples.validResults[0])).toBe(false)
  })

  it('keeps every v1 generated declaration intact when the manifest includes v2', () => {
    temporary(directory => {
      cpSync(contracts, directory, { recursive: true })
      const file = join(directory, 'manifest.json')
      const { extensions: _extensions, ...legacy } = manifest
      writeFileSync(file, JSON.stringify(legacy))
      const v1 = generateContracts(directory)
      const combined = generateContracts()
      for (const language of ['ts', 'kotlin'] as const) {
        const declarations = combined[language].trimEnd().split('\n\n')
        for (const declaration of v1[language].trimEnd().split('\n\n')) {
          expect(declarations, language).toContain(declaration)
        }
      }
      writeFileSync(file, JSON.stringify({
        ...legacy, extensions: [{ protocolVersion: 2, schemas: [legacy.schemas[0]] }],
      }))
      expect(() => generateContracts(directory)).toThrow('Invalid schema path in contracts manifest')
    })
  })

  it.each([1, 2])('requires literal filename separators in the v%i manifest', version => {
    temporary(directory => {
      cpSync(contracts, directory, { recursive: true })
      const file = join(directory, 'manifest.json')
      const draft = 'https://json-schema.org/draft/2020-12/schema'
      for (const [name, accepted] of [
        ['separator-fixture.schema.json', true],
        ['separator-fixture-schema.json', false],
        ['separator-fixture.schema-json', false],
      ] as const) {
        const schema = 'v' + version + '/' + name
        const entry = { schema }
        const indexed = version === 1
          ? { ...manifest, schemas: [...manifest.schemas, entry] }
          : { ...manifest, extensions: manifest.extensions.map(extension => ({
            ...extension, schemas: [...extension.schemas, entry],
          })) }
        writeFileSync(file, JSON.stringify(indexed))
        writeFileSync(join(directory, schema), JSON.stringify({
          $schema: draft, $id: 'https://schemas.lemma.invalid/life/' + schema,
          title: 'SeparatorFixture', type: 'string',
        }))
        if (accepted) {
          expect(generateContracts(directory).ts).toContain('export type SeparatorFixture = string')
        } else {
          expect(() => generateContracts(directory), schema).toThrow('Invalid schema path in contracts manifest')
        }
      }
    })
  })

  it('traces a blank tab and refuses navigation references from the prior snapshot', () => {
    const tab = contractsByEntry.find(entry => entry.schema === 'v2/browser-tab-act.schema.json')!
    const read = contractsByEntry.find(entry => entry.schema === 'v1/browser-read.schema.json')!
    const act = contractsByEntry.find(entry => entry.schema === 'v1/browser-act.schema.json')!
    const open = tab.examples.valid[0]
    const opened = tab.examples.validResults[0]
    const previous: BrowserDocumentProjection = {
      ...read.examples.validResults[0].document,
      session_id: open.session_id,
      snapshot_ref: open.args.snapshot_ref,
    }
    const blankTab = {
      tabRef: 'fixture-new-tab',
      document: {
        session_id: open.session_id,
        snapshot_ref: 'fixture-blank-snapshot',
        summary: 'Blank tab',
        targets: [],
      } satisfies BrowserDocumentProjection,
    }
    const fresh = blankTab.document

    const resolveFixtureTarget = (observed: BrowserDocumentProjection, request: BrowserActInput, step: BrowserNavigate) =>
      observed.session_id === request.session_id && observed.snapshot_ref === request.snapshot_ref &&
      observed.targets.some(target => target.target_ref === step.target_ref) ? 'fixture-match' : 'stale_ref'

    expect(open.args.operation).toEqual({ kind: 'open_tab' })
    expect(validator.getSchema(tab.schemaDoc.$id)(open)).toBe(true)
    expect(validator.getSchema(tab.schemaDoc.$id + tab.result)(opened)).toBe(true)
    // The observation binds the new tab to the fresh document outside the wire reply.
    expect(opened.result.receipt).toEqual({ kind: 'opened', tab_ref: blankTab.tabRef })
    for (const document of [previous, fresh]) {
      expect(validator.getSchema(read.schemaDoc.$id + read.result)({ kind: 'snapshot', document })).toBe(true)
    }
    expect(fresh.snapshot_ref).not.toBe(previous.snapshot_ref)

    const priorTarget: BrowserNavigate = { kind: 'navigate', target_ref: previous.targets[0].target_ref }
    const priorRequest: BrowserActInput = {
      session_id: previous.session_id, snapshot_ref: previous.snapshot_ref, steps: [priorTarget],
    }
    const withFreshSnapshot = { ...priorRequest, snapshot_ref: fresh.snapshot_ref }
    const checkAct = validator.getSchema(act.schemaDoc.$id)
    expect(checkAct(priorRequest)).toBe(true)
    expect(checkAct(withFreshSnapshot)).toBe(true)
    expect(resolveFixtureTarget(previous, priorRequest, priorTarget)).toBe('fixture-match')
    expect(resolveFixtureTarget(fresh, priorRequest, priorTarget)).toBe('stale_ref')
    expect(resolveFixtureTarget(fresh, withFreshSnapshot, priorTarget)).toBe('stale_ref')
  })

  it('enforces projection limits and uses the same synthetic document on both wire paths', () => {
    const browser = contractsByEntry.find(entry => entry.schema === 'v1/browser-read.schema.json')!
    const device = contractsByEntry.find(entry => entry.schema === 'v1/device-result.schema.json')!
    const access = contractsByEntry.find(entry => entry.schema === 'v1/access.schema.json')!
    const snapshot = browser.examples.validResults[0]
    const { document } = snapshot
    const target = document.targets[0]
    const summary = 'x'.repeat(160)
    const targets = Array.from({ length: 20 }, (_, index) => ({ ...target, target_ref: `target-${index}` }))
    expect(device.examples.valid.find((row: { payload: { kind?: string } }) => row.payload.kind === 'snapshot')
      .payload.document).toEqual(document)
    const snapshotCheck = validator.getSchema(browser.schemaDoc.$id + browser.result)
    expect(snapshotCheck({ ...snapshot, document: { ...document, summary, targets } })).toBe(true)
    expect(snapshotCheck({ ...snapshot, document: { ...document, summary: summary + 'x', targets } })).toBe(false)
    expect(snapshotCheck({ ...snapshot, document: { ...document, targets: [...targets, target] } })).toBe(false)

    const status = access.examples.validResults.find((row: { kind: string }) => row.kind === 'status')
    const sources = Array.from({ length: 20 }, (_, index) => ({ ...status.sources[0], recipe_id: `recipe-${index}` }))
    const statusCheck = validator.getSchema(access.schemaDoc.$id + access.result)
    expect(statusCheck({ ...status, sources })).toBe(true)
    expect(statusCheck({ ...status, sources: [...sources, status.sources[0]] })).toBe(false)
  })

  it('round-trips bounded choices inside the same field on both snapshot wire paths', () => {
    const browser = contractsByEntry.find(entry => entry.schema === 'v1/browser-read.schema.json')!
    const device = contractsByEntry.find(entry => entry.schema === 'v1/device-result.schema.json')!
    const toolCheck = validator.getSchema(browser.schemaDoc.$id + browser.result)
    const deviceCheck = validator.getSchema(device.schemaDoc.$id)
    const snapshot = browser.examples.validResults.find((row: typeof browser.examples.validResults[number]) =>
      row.document.targets.some((target: { choices?: unknown[] }) => target.choices))
    const reply = device.examples.valid.find((row: typeof device.examples.valid[number]) =>
      row.payload.document?.targets.some((target: { choices?: unknown[] }) => target.choices))
    const fromDevice = JSON.parse(JSON.stringify(reply))
    const fromTool = JSON.parse(JSON.stringify(snapshot))
    expect(deviceCheck(fromDevice)).toBe(true)
    expect(toolCheck(fromTool)).toBe(true)
    expect(fromDevice.payload).toEqual(fromTool)
    const { document } = fromTool
    const field = document.targets.find((target: { choices?: unknown[] }) => target.choices)
    const choices = Array.from({ length: 20 }, (_, index) => ({ ...field.choices[0], option_ref: `option-${index}` }))
    const withChoices = (options: typeof choices) =>
      ({ ...fromTool, document: { ...document, targets: [{ ...field, choices: options }] } })
    expect(toolCheck(withChoices(choices))).toBe(true)
    expect(toolCheck(withChoices([...choices, field.choices[0]]))).toBe(false)
  })

  it('round-trips zero and partial progress from every device interruption to the tool shape', () => {
    const browser = contractsByEntry.find(entry => entry.schema === 'v1/browser-act.schema.json')!
    const device = contractsByEntry.find(entry => entry.schema === 'v1/device-result.schema.json')!
    const toolCheck = validator.getSchema(browser.schemaDoc.$id + browser.result)
    const deviceCheck = validator.getSchema(device.schemaDoc.$id)
    for (const outcome of ['paused', 'waiting_for_owner', 'handed_over']) {
      const examples = device.examples.valid.filter((reply: { outcome: string }) => reply.outcome === outcome)
      expect(examples.map((reply: { payload: { results?: unknown[] } }) => reply.payload.results?.length))
        .toEqual([undefined, 0, 2])
      for (const example of examples) {
        const reply = JSON.parse(JSON.stringify(example))
        expect(deviceCheck(reply)).toBe(true)
        const { results = [], ...detail } = reply.payload
        const tool = JSON.parse(JSON.stringify({ outcome: reply.outcome, ...detail, results }))
        expect(toolCheck(tool)).toBe(true)
        expect(browser.examples.validResults).toContainEqual(tool)
      }
      const reply = examples[2]
      const results = Array.from({ length: 5 }, (_, step_index) => ({ outcome: 'applied', step_index }))
      const { results: _partial, ...detail } = reply.payload
      for (const count of [5, 6]) {
        const batch = count === 5 ? results : [...results, results[0]]
        expect(deviceCheck({ ...reply, payload: { ...detail, results: batch } })).toBe(count === 5)
        expect(toolCheck({ outcome, ...detail, results: batch })).toBe(count === 5)
      }
    }
  })

  it('generates deterministic TypeScript and Kotlin and rejects TypeScript drift', () => {
    temporary(directory => {
      const run = (args: string[]) => spawnSync(process.execPath, [join(contracts, 'generate.mjs'), ...args], {
        encoding: 'utf8',
      })
      const ts = join(directory, 'index.ts')
      const kotlin = join(directory, 'LemmaLifeContracts.kt')
      const ts2 = join(directory, 'index2.ts')
      const kotlin2 = join(directory, 'LemmaLifeContracts2.kt')
      for (const [tsOut, kotlinOut] of [[ts, kotlin], [ts2, kotlin2]]) {
        const runResult = run(['--ts-out', tsOut, '--kotlin-out', kotlinOut])
        expect(runResult.status, runResult.stderr).toBe(0)
      }
      expect(readFileSync(ts)).toEqual(readFileSync(ts2))
      expect(readFileSync(kotlin)).toEqual(readFileSync(kotlin2))
      expect(readFileSync(ts)).toEqual(readFileSync(resolve('src/contracts/index.ts')))
      expect(run(['--check']).status).toBe(0)
      writeFileSync(ts, '// stale output\n')
      expect(run(['--check', '--ts-out', ts]).status).not.toBe(0)
    })
  })

  it('fails on unsupported schema vocabulary and unknown references', () => {
    temporary(directory => {
      cpSync(contracts, directory, { recursive: true })
      const file = join(directory, 'v1/browser-act.schema.json')
      const schema = readJson(file)
      writeFileSync(file, JSON.stringify({ ...schema, anyOf: [{ type: 'object' }] }))
      expect(() => generateContracts(directory)).toThrow('Unsupported schema keyword: anyOf')
      schema.properties.optional_tag = { const: 'example' }
      writeFileSync(file, JSON.stringify(schema))
      expect(() => generateContracts(directory)).toThrow('Unsupported optional constant: optional_tag')
      delete schema.properties.optional_tag
      schema.properties.session_id = { $ref: 'https://schemas.lemma.invalid/life/v1/nonexistent.schema.json' }
      writeFileSync(file, JSON.stringify(schema))
      expect(() => generateContracts(directory)).toThrow('Unknown contract reference')
    })
  })

  it('generates untagged unions of disjoint closed objects', () => {
    temporary(directory => {
      cpSync(contracts, directory, { recursive: true })
      const file = join(directory, 'v1/life-context.schema.json')
      const schema = readJson(file)
      const text = { type: 'string' }
      const element = {
        title: 'ElementFixture', type: 'object', additionalProperties: false,
        properties: { element: text }, required: ['element'],
      }
      const capture = {
        title: 'CaptureFixture', type: 'object', additionalProperties: false,
        properties: { capture: text, label: text }, required: ['capture'],
      }
      const generate = (oneOf: object[]) => {
        schema.$defs = { ...schema.$defs, UntaggedFixture: { title: 'UntaggedFixture', oneOf } }
        writeFileSync(file, JSON.stringify(schema))
        return generateContracts(directory)
      }

      const generated = generate([element, capture])
      expect(generated.ts).toContain('export type UntaggedFixture = ElementFixture | CaptureFixture')
      expect(generated.kotlin).toContain('sealed interface UntaggedFixture')
      expect(generated.kotlin.match(/\) : UntaggedFixture\b/g)).toHaveLength(2)

      // Two variants can accept the same object even with different required
      // fields, if each variant allows the other's required field.
      expect(() => generate([
        element,
        { ...capture, properties: { ...capture.properties, position: text } },
        { ...capture, title: 'PositionFixture', required: ['position'], properties: { position: text, capture: text } },
      ])).toThrow('disjoint')
      expect(() => generate([element, { ...capture, additionalProperties: true }])).toThrow('disjoint')
    })
  })

  it('typechecks closed empty objects and the repaired output variants', () => {
    temporary(directory => {
      const file = join(directory, 'wire-typecheck.ts')
      const generated = JSON.stringify(resolve('src/contracts/index.ts'))
      writeFileSync(file, `
        import type {
          AccessInput, BrowserActResult, BrowserDocumentTarget, BrowserSafetyStepResultV2, BrowserSecureFillStepV2,
          BrowserTabActInputV2, BrowserTabActResultV2, BrowserTabOperationV2, DevicePausedPayload,
          BrowserViewMarkTargetV2, DeviceSecureFillStepV2, NextDeviceArgs, TabsDeviceArgs,
        } from ${generated}
        const element: BrowserViewMarkTargetV2 = { element_id: 'pm:heading' }
        const area: BrowserViewMarkTargetV2 = { capture_id: 'fixture', rect: { x: 0, y: 0, w: 10, h: 10 } }
        // @ts-expect-error mark targets require a whole alternative
        const missing: BrowserViewMarkTargetV2 = { capture_id: 'fixture' }
        const both = { ...element, ...area }
        // @ts-expect-error including both target alternatives is invalid even through a variable
        const mixed: BrowserViewMarkTargetV2 = both
        const secureFill: BrowserSecureFillStepV2 = { secure_fill: { ref: 'e7', kind: 'code' } }
        const phoneFill: DeviceSecureFillStepV2 = { kind: 'secure_fill', target_ref: 'field-fixture', fill_kind: 'password' }
        const filled: BrowserSafetyStepResultV2 = { outcome: 'filled', step_index: 0 }
        // @ts-expect-error a secure fill is a request for the phone to supply the value
        const callerSupplied: BrowserSecureFillStepV2 = { secure_fill: { ref: 'e7', kind: 'code', value: 'fixture-secret' } }
        // @ts-expect-error a safety result carries only the status and its position
        const returnedValue: BrowserSafetyStepResultV2 = { outcome: 'filled', step_index: 0, value: 'fixture-secret' }
        const next: NextDeviceArgs = {}
        const tabs: TabsDeviceArgs = {}
        const select: BrowserTabOperationV2 = { kind: 'select_tab', tab_ref: 'fixture-tab' }
        const tabAct: BrowserTabActInputV2 = {
          protocol_version: 2, session_id: 'session-fixture', args: { snapshot_ref: 'snapshot-fixture', operation: select },
        }
        // @ts-expect-error a tab request cannot be sent on v1
        const oldVersion: BrowserTabActInputV2 = { ...tabAct, protocol_version: 1 }
        // @ts-expect-error the close operation requires an opaque tab reference
        const noTarget: BrowserTabOperationV2 = { kind: 'close_tab' }
        // @ts-expect-error open creates a blank tab and accepts no destination
        const openWithUrl: BrowserTabOperationV2 = { kind: 'open_tab', url: 'https://example.invalid' }
        const sameTab: BrowserTabActResultV2 = { protocol_version: 2, result: {
          outcome: 'done', receipt: { kind: 'already_selected', tab_ref: 'fixture-tab' },
        } }
        const fabricated: BrowserTabActResultV2 = { protocol_version: 2, result: {
          outcome: 'waiting_for_owner', request_ref: 'fixture-request',
          // @ts-expect-error the owner-waiting result cannot carry a completed receipt
          receipt: { kind: 'opened', tab_ref: 'fixture-tab' },
        } }
        // @ts-expect-error an empty wire object never accepts a scalar
        const scalar: NextDeviceArgs = 1
        // @ts-expect-error an empty wire object never accepts an array
        const array: TabsDeviceArgs = []
        const untypedFields = { extra: true }
        // @ts-expect-error an empty wire object has no writable fields even through a variable
        const fields: NextDeviceArgs = untypedFields
        const paused: BrowserActResult = { outcome: 'paused', reason: 'offline', results: [] }
        const waiting: BrowserActResult = { outcome: 'waiting_for_owner', request_ref: 'fixture', results: [] }
        const choice = { option_ref: 'fixture', label: 'Paper' }
        const field: BrowserDocumentTarget = { kind: 'field', target_ref: 'fixture', label: 'Theme', choices: [choice] }
        // @ts-expect-error choices belong only to fields
        const button: BrowserDocumentTarget = { kind: 'button', target_ref: 'fixture', label: 'Read', choices: [choice] }
        const devicePause: DevicePausedPayload = { reason: 'offline', results: [{ outcome: 'applied', step_index: 0 }] }
        // @ts-expect-error a result must identify the batch outcome
        const missingOutcome: BrowserActResult = { results: [] }
        const status = { kind: 'status', sources: [] } as const
        // @ts-expect-error callers cannot supply a source discovery projection
        const statusInput: AccessInput = { kind: status.kind, sources: status.sources }
      `)
      const check = spawnSync(process.execPath, [
        require.resolve('typescript/bin/tsc'), '--strict', '--noEmit', '--skipLibCheck', file,
      ], { cwd: directory, encoding: 'utf8' })
      expect(check.status, check.stdout + check.stderr).toBe(0)
    })
  })

  it('keeps missing values distinct from explicit null in both targets', () => {
    temporary(directory => {
      cpSync(contracts, directory, { recursive: true })
      const file = join(directory, 'v1/life-context.schema.json')
      const schema = readJson(file)
      schema.properties.optional_note = { type: ['string', 'null'] }
      schema.properties.required_note = { type: ['string', 'null'] }
      schema.required.push('required_note')
      writeFileSync(file, JSON.stringify(schema))
      const generated = generateContracts(directory)
      expect(generated.ts).toContain('readonly optional_note?: string | null')
      expect(generated.ts).toContain('readonly required_note: string | null')
      expect(generated.kotlin).toContain('val optional_note: WireField<String?> = WireField.Missing')
      expect(generated.kotlin).toContain('val required_note: String?')
    })
  })
})
