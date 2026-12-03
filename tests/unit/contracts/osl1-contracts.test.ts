import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { generateContracts } from '../../../contracts/generate.mjs'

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

  it('typechecks closed empty objects and the repaired output variants', () => {
    temporary(directory => {
      const file = join(directory, 'wire-typecheck.ts')
      const generated = JSON.stringify(resolve('src/contracts/index.ts'))
      writeFileSync(file, `
        import type {
          AccessInput, BrowserActResult, BrowserDocumentTarget, BrowserTabActInputV2, BrowserTabActResultV2,
          BrowserTabOperationV2, DevicePausedPayload, NextDeviceArgs, TabsDeviceArgs,
        } from ${generated}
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
