import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import manifest from '../../../contracts/manifest.json'
import common from '../../../contracts/v1/common.schema.json'
import request from '../../../contracts/v2/site-access-request.schema.json'
import schema from '../../../contracts/v2/site-access-lease.schema.json'
import examples from '../../../contracts/v2/site-access-lease.fixtures.json'
import type { SiteAccessLease } from '../../../src/contracts'

const Ajv2020 = createRequire(import.meta.url)('ajv/dist/2020.js').default
const validator = new Ajv2020({ strict: true })
validator.addFormat('date-time', (value: string) => Number.isFinite(Date.parse(value)))
validator.addSchema([common, request])
const validate = validator.compile(schema)
const example = examples.valid[0]

describe('OS-L60 site-access lease', () => {
  it('registers a complete phone grant and rejects a zero epoch and a revoked grant', () => {
    expect(manifest.extensions.find(e => e.protocolVersion === 2)?.schemas).toContainEqual({
      schema: 'v2/site-access-lease.schema.json', fixtures: 'v2/site-access-lease.fixtures.json',
    })
    expect(examples.valid).toHaveLength(1)
    expect(examples.invalid).toHaveLength(2)
    expect(validate(example), JSON.stringify(validate.errors)).toBe(true)
    expect(example.revision).toBe(example.policy.revision)
    expect(example.grants[0].user_id).toBe(example.owner)
    expect(example.grants[0].phone_id).toBe(example.phone)
    for (const invalid of examples.invalid) expect(validate(invalid)).toBe(false)
  })

  it('accepts epochs above 32 bits and UTC timestamps with PostgreSQL precision', () => {
    const lease: SiteAccessLease = {
      owner: example.owner, phone: example.phone, epoch: 2 ** 32, revision: example.revision,
      issued_at: '2026-12-11T12:00:00.123456+00:00', groups: [], grants: [],
      policy: { ...example.policy, targets: [] },
    }
    expect(validate(lease)).toBe(true)
    expect(validate({ ...lease, issued_at: '2026-12-11T12:00:00+03:00' })).toBe(false)
    expect(validate({ ...lease, epoch: 1.5 })).toBe(false)
    const sentinel = { ...example.grants[0], expires_at: '10000-01-01T05:29:59+05:30' }
    expect(validate({ ...example, grants: [sentinel] })).toBe(true)
    expect(validate({ ...example, grants: [{ ...sentinel, expires_at: 'tomorrow' }] })).toBe(false)
    expect(validate({ ...lease, policy: { revision: lease.revision } })).toBe(false)
  })

  it('requires the public lease fields, group memberships and every owner-readable grant column', () => {
    for (const omitted of Object.keys(example)) {
      expect(validate(Object.fromEntries(Object.entries(example).filter(([key]) => key !== omitted))), omitted).toBe(false)
    }
    const group = { id: example.phone, sites: ['https://reading.invalid'] }
    expect(validate({ ...example, groups: [group] })).toBe(true)
    expect(validate({ ...example, groups: [{ id: group.id }] })).toBe(false)
    for (const omitted of Object.keys(example.grants[0])) {
      const grant = Object.fromEntries(Object.entries(example.grants[0]).filter(([key]) => key !== omitted))
      expect(validate({ ...example, grants: [grant] }), omitted).toBe(false)
    }
    expect(validate({ ...example, grants: [{ ...example.grants[0], private_column: 'unexpected' }] })).toBe(false)
  })
})
