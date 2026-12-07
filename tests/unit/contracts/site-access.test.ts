import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { siteAccessListSemantics } from '../../../contracts/v2/site-access-list.validate'
import { generateContracts } from '../../../contracts/generate.mjs'
import type { SiteAccessList, SiteAccessRequestInput, SiteAccessRequestResult, SiteAccessRevokeInput } from '../../../src/contracts'

const require = createRequire(import.meta.url)
const Ajv2020 = require('ajv/dist/2020.js').default
const read = (path: string) => JSON.parse(readFileSync(resolve('contracts', path), 'utf8'))
const manifest = read('manifest.json')
const entries = [...manifest.schemas, ...manifest.extensions.flatMap((entry: { schemas: unknown[] }) => entry.schemas)]
const validator = new Ajv2020({ strict: true })
validator.addFormat('date-time', (value: string) => {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().replace('.000Z', 'Z') === value
})
for (const entry of entries) validator.addSchema(read(entry.schema))

describe('OS-L38 site access contracts', () => {
  for (const name of ['request', 'revoke', 'list']) {
    const schema = read(`v2/site-access-${name}.schema.json`)
    const fixtures = read(`v2/site-access-${name}.fixtures.json`)
    for (const [definition, valid, invalid] of [
      ['DeviceCommand', 'validCommands', 'invalidCommands'],
      ['DeviceResult', 'validDeviceResults', 'invalidDeviceResults'],
    ]) {
      it(`validates ${name} ${definition} fixtures through the registered schema`, () => {
        const check = validator.getSchema(`${schema.$id}#/$defs/${definition}`)
        expect(check).toBeDefined()
        expect(fixtures[valid].length).toBeGreaterThan(0)
        expect(fixtures[invalid].length).toBeGreaterThan(0)
        for (const example of fixtures[valid]) {
          expect(check(JSON.parse(JSON.stringify(example))), JSON.stringify(check.errors)).toBe(true)
        }
        for (const example of fixtures[invalid]) expect(check(example)).toBe(false)
      })
    }
  }

  it('enforces one row per origin and null installed grant IDs at both consumer boundaries', () => {
    const fixtures = read('v2/site-access-list.fixtures.json')
    for (const example of fixtures.valid) expect(siteAccessListSemantics(example)).toBe(true)
    for (const example of fixtures.invalidSemantic) expect(siteAccessListSemantics(example)).toBe(false)
  })

  it('covers both access levels, both durations, pending and every refusal', () => {
    const fixtures = read('v2/site-access-request.fixtures.json')
    const results = fixtures.validResults as SiteAccessRequestResult[]
    expect(results.some(result => result.status === 'pending')).toBe(true)
    expect(results.flatMap(result => result.status === 'refused' ? [result.reason] : []).sort())
      .toEqual(['declined', 'invalid', 'never-ask', 'timeout'])
    expect(results.flatMap(result => result.status === 'granted' ? [`${result.level}/${result.duration}`] : []).sort())
      .toEqual(['everyday/session', 'everyday/until-revoked', 'read-only/session', 'read-only/until-revoked'])
  })

  it('never treats proof material as a public request result', () => {
    const schema = read('v2/site-access-request.schema.json')
    const fixture = read('v2/site-access-request.fixtures.json').validDeviceResults[0]
    const check = validator.getSchema(`${schema.$id}#/$defs/Result`)
    expect(check(fixture.result)).toBe(false)
    const { proof: _proof, ...publicResult } = fixture.result
    expect(check(publicResult)).toBe(true)
  })

  it('generates TypeScript and Kotlin for the request, list and both revoke targets', () => {
    const request: SiteAccessRequestInput = read('v2/site-access-request.fixtures.json').valid[0]
    const revokes = read('v2/site-access-revoke.fixtures.json').valid as SiteAccessRevokeInput[]
    const list: SiteAccessList = read('v2/site-access-list.fixtures.json').valid[1]
    expect(request.level).toBe('read-only')
    expect(new Set(revokes.map(revoke => revoke.target.kind))).toEqual(new Set(['grant', 'installed']))
    expect(new Set(revokes.map(revoke => revoke.revoked_from))).toEqual(new Set(['phone', 'web', 'ipad']))
    expect(list.sites.map(site => site.source)).toEqual(['installed', 'granted'])
    const generated = generateContracts()
    expect(readFileSync(resolve('src/contracts/index.ts'), 'utf8')).toBe(generated.ts)
    for (const name of ['SiteAccessRequestInput', 'SiteAccessRevokeInput', 'SiteAccessList',
      'SiteAccessRequestDeviceCommand', 'SiteAccessRequestDeviceResult', 'SiteAccessRevokeDeviceCommand']) {
      expect(generated.ts).toContain(`export interface ${name}`)
      expect(generated.kotlin).toContain(`data class ${name}(`)
    }
    expect(generated.kotlin).toContain('sealed interface SiteAccessRevokeTarget')
    expect(generated.kotlin).toContain('sealed interface SiteAccessRequestResult')
  })
})
