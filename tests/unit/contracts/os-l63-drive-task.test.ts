import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import manifest from '../../../contracts/manifest.json'
import schema from '../../../contracts/v2/drive-task.schema.json'
import fixtures from '../../../contracts/v2/drive-task.fixtures.json'

const require = createRequire(import.meta.url)
const Ajv2020 = require('ajv/dist/2020.js').default
const ajv = new Ajv2020({ strict: true })
ajv.addFormat('date-time', (value: string) => Number.isFinite(Date.parse(value)))
const validate = ajv.compile(schema)

describe('OS-L63 Drive task records', () => {
  it('registers the v2 schema and checks all fixtures', () => {
    expect(manifest.extensions.find(v => v.protocolVersion === 2)?.schemas).toContainEqual({
      schema: 'v2/drive-task.schema.json', fixtures: 'v2/drive-task.fixtures.json',
    })
    for (const fixture of fixtures.valid) expect(validate(fixture)).toBe(true)
    for (const fixture of fixtures.invalid) expect(validate(fixture)).toBe(false)
  })
})
