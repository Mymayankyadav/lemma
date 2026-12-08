import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { generateContracts } from '../../../contracts/generate.mjs'
import { validateBrowserViewStepSemantics } from '../../../contracts/v2/browser-view-step.validate.ts'
import { validateOwnerCaptureSemantics } from '../../../contracts/v2/owner-capture.validate.ts'
import type { BrowserViewStepV2, SiteRuleV2 } from '../../../src/contracts'

const require = createRequire(import.meta.url)
const Ajv2020 = require('ajv/dist/2020.js').default
const readContract = (path: string) => JSON.parse(readFileSync(resolve('contracts', path), 'utf8'))
const names = ['browser-view-step', 'owner-capture', 'media-info', 'handoff-turn', 'site-rule'] as const
const contracts = names.map(name => ({
  schema: `v2/${name}.schema.json`,
  fixtures: `v2/${name}.fixtures.json`,
}))
const schemas = contracts.map(({ schema }) => readContract(schema))
const [viewSteps, captures, media, handoffs, siteRules] = contracts.map(({ fixtures }) => readContract(fixtures))

const validator = new Ajv2020({ strict: true })
validator.addFormat('date-time', (value: string) => Number.isFinite(Date.parse(value)))
validator.addSchema(readContract('v1/common.schema.json'))
validator.addSchema(readContract('v1/site-rule.schema.json'))
for (const schema of schemas) validator.addSchema(schema)

function validate(name: typeof names[number], wire: unknown): boolean {
  return validator.getSchema(`https://schemas.lemma.invalid/life/v2/${name}.schema.json`)(wire)
}

describe('OS-L46 co-browsing contracts', () => {
  it('indexes all five extensions and generates their TypeScript and Kotlin shapes', () => {
    const manifest = readContract('manifest.json')
    const extensions = manifest.extensions.find((entry: { protocolVersion: number }) => entry.protocolVersion === 2)
    expect(extensions?.schemas).toEqual(expect.arrayContaining(contracts))

    const generated = generateContracts()
    for (const name of ['OwnerCaptureV2', 'MediaInfoV2', 'HandoffTurnV2', 'SiteRuleV2']) {
      expect(generated.ts).toContain(`export interface ${name} {`)
      expect(generated.kotlin).toContain(`data class ${name}(`)
    }
    expect(generated.ts).toContain('export type BrowserViewStepV2 = ')
    expect(generated.kotlin).toContain('sealed interface BrowserViewStepV2')
  })

  it('checks the reference, mark and overlay limits in the standalone schema', () => {
    const element_id = 'pm:comparison-table'
    const answer = {
      kind: 'say',
      text: '💬'.repeat(4000),
      refs: [{ n: 1, element_id, quote: 'q'.repeat(200) }],
    } satisfies BrowserViewStepV2
    const annotation = {
      kind: 'annotate',
      marks: Array.from({ length: 12 }, (_, index) => ({
        type: 'box',
        target: { element_id: `pm:row-${index}` },
        label: 'λ'.repeat(80),
      })),
    } satisfies BrowserViewStepV2
    const overlay = {
      kind: 'highlight',
      element_ids: Array.from({ length: 50 }, (_, index) => `pm:row-${index}`),
      reason: 'r'.repeat(80),
    } satisfies BrowserViewStepV2

    for (const step of [answer, annotation, overlay]) expect(validate('browser-view-step', step)).toBe(true)
    for (const step of [
      { ...answer, text: answer.text + 'x' },
      { ...answer, refs: [{ ...answer.refs[0], quote: 'q'.repeat(201) }] },
      { ...annotation, marks: [...annotation.marks, { type: 'box', target: { element_id } }] },
      { ...overlay, element_ids: [...overlay.element_ids, element_id] },
      { ...overlay, reason: overlay.reason + 'x' },
      ...viewSteps.invalid,
    ]) expect(validate('browser-view-step', step)).toBe(false)
  })

  it('validates the exact untagged target alternatives before sending marks', () => {
    for (const step of viewSteps.valid) {
      expect(validate('browser-view-step', step)).toBe(true)
      expect(validateBrowserViewStepSemantics(step)).toBe(true)
    }
    for (const step of viewSteps.invalidSemantic) {
      expect(validate('browser-view-step', step)).toBe(true)
      expect(validateBrowserViewStepSemantics(step)).toBe(false)
    }
  })

  it('requires a number for a pin and text for a label in the standalone schema', () => {
    const target = { element_id: 'pm:comparison-table' }
    const annotation = (mark: object) => ({ kind: 'annotate', marks: [{ ...mark, target }] })
    const pin = { type: 'pin', n: 1, label: 'First table' }
    const label = { type: 'label', n: 1, label: 'First table' }
    expect(validate('browser-view-step', annotation(pin))).toBe(true)
    expect(validate('browser-view-step', annotation(label))).toBe(true)
    expect(validate('browser-view-step', annotation({ type: 'pin', label: pin.label }))).toBe(false)
    expect(validate('browser-view-step', annotation({ type: 'label', n: label.n }))).toBe(false)
  })

  it('caps capture outline bytes, captured text and video caption lines', () => {
    const capture = captures.valid.find((example: { kind: string }) => example.kind === 'video_moment')
    const outline = `<p>${'é'.repeat(8188)}z</p>`
    const captions = Array.from({ length: 60 }, (_, t) => ({ t, text: 'Captured caption' }))
    const atLimit = { ...capture, outline, text: 'α'.repeat(8000), video: { ...capture.video, captions } }
    expect(validate('owner-capture', atLimit)).toBe(true)
    expect(validateOwnerCaptureSemantics(atLimit)).toBe(true)
    expect(validateOwnerCaptureSemantics({ ...atLimit, outline: `${outline}z` })).toBe(false)
    expect(validate('owner-capture', { ...atLimit, text: atLimit.text + 'x' })).toBe(false)
    expect(validate('owner-capture', {
      ...atLimit,
      video: { ...atLimit.video, captions: [...captions, { t: 60, text: 'Excess line' }] },
    })).toBe(false)
  })

  it('allows the media and hand-off fixtures without URL or authority fields outside the contract', () => {
    for (const fixture of media.valid) expect(validate('media-info', fixture)).toBe(true)
    for (const fixture of media.invalid) expect(validate('media-info', fixture)).toBe(false)
    for (const fixture of handoffs.valid) expect(validate('handoff-turn', fixture)).toBe(true)
    for (const fixture of handoffs.invalid) expect(validate('handoff-turn', fixture)).toBe(false)
    expect(validate('handoff-turn', { ...handoffs.valid[0], question: 'q'.repeat(2000) })).toBe(true)
  })

  it('adds the three media-save decisions through the opt-in v2 site rule', () => {
    const validateLegacy = validator.getSchema('https://schemas.lemma.invalid/life/v1/site-rule.schema.json')
    const decisions: SiteRuleV2['decision'][] = ['blocked', 'ask-every-time', 'allow']
    expect(siteRules.valid.map(({ decision }: SiteRuleV2) => decision)).toEqual(decisions)
    for (const rule of siteRules.valid) {
      expect(validate('site-rule', rule)).toBe(true)
      expect(validateLegacy(rule)).toBe(false)
    }
    for (const rule of siteRules.invalid) expect(validate('site-rule', rule)).toBe(false)
    for (const rule of readContract('v1/site-rule.fixtures.json').valid) expect(validateLegacy(rule)).toBe(true)
  })
})
