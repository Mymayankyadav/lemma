import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import manifest from '../../../contracts/manifest.json'
import common from '../../../contracts/v1/common.schema.json'
import schema from '../../../contracts/v2/owner-message.schema.json'
import fixtures from '../../../contracts/v2/owner-message.fixtures.json'
import type { OwnerMessageV2 } from '../../../src/contracts'

const require = createRequire(import.meta.url)
const Ajv2020 = require('ajv/dist/2020.js').default
const ajv = new Ajv2020({ strict: true })
ajv.addFormat('date-time', (value: string) => Number.isFinite(Date.parse(value)))
ajv.addSchema(common)
const validate = ajv.compile(schema)

describe('OS-L59 owner message contract', () => {
  it('registers the schema and its examples as a v2 extension', () => {
    expect(manifest.extensions.find(v => v.protocolVersion === 2)?.schemas).toContainEqual({
      schema: 'v2/owner-message.schema.json', fixtures: 'v2/owner-message.fixtures.json',
    })
    for (const fixture of fixtures.valid) expect(validate(fixture)).toBe(true)
    for (const fixture of fixtures.invalid) expect(validate(fixture)).toBe(false)
  })

  it('accepts four UUIDs and counts astral characters as single code points', () => {
    const message: OwnerMessageV2 = { text: '📐'.repeat(2000), capture_ids: Array(4).fill(fixtures.valid[1].capture_ids[0]) }
    expect(validate(message)).toBe(true)
    expect(validate({ ...message, text: message.text + 'x' })).toBe(false)
    expect(validate({ ...message, capture_ids: [...message.capture_ids, message.capture_ids[0]] })).toBe(false)
  })
})
