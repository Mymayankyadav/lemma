import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import manifest from '../../../contracts/manifest.json'
import common from '../../../contracts/v1/common.schema.json'
import view from '../../../contracts/v2/browser-view-step.schema.json'
import capture from '../../../contracts/v2/owner-capture.schema.json'
import message from '../../../contracts/v2/owner-message.schema.json'
import handoff from '../../../contracts/v2/handoff-turn.schema.json'
import ownerFixtures from '../../../contracts/v2/owner-message.fixtures.json'
import schema from '../../../contracts/v2/private-companion.schema.json'
import fixtures from '../../../contracts/v2/private-companion.fixtures.json'

const require = createRequire(import.meta.url)
const Ajv2020 = require('ajv/dist/2020.js').default
const ajv = new Ajv2020({ strict: true })
ajv.addFormat('date-time', (value: string) => Number.isFinite(Date.parse(value)))
for (const contract of [common, view, capture, message, handoff]) ajv.addSchema(contract)
const validate = ajv.compile(schema)

describe('OS-L66 private Companion contract', () => {
  it('registers the closed v2 schema and validates every fixture', () => {
    expect(manifest.extensions.find(v => v.protocolVersion === 2)?.schemas).toContainEqual({
      schema: 'v2/private-companion.schema.json', fixtures: 'v2/private-companion.fixtures.json',
    })
    for (const fixture of fixtures.valid) expect(validate(fixture)).toBe(true)
    for (const fixture of fixtures.invalid) expect(validate(fixture)).toBe(false)
  })

  it('bounds content and excludes unrecognised fields, including object storage references', () => {
    const message = fixtures.valid[0]
    const capture = fixtures.valid[2]
    expect(validate({...message, message:{text:'x'.repeat(2001),capture_ids:[]}})).toBe(false)
    const image = {mime:'image/jpeg',width:1,height:1,bytes:4,redactions:[]}
    expect(validate({...capture,capture:{...capture.capture,image},image_base64:'/9j/2Q=='})).toBe(true)
    expect(validate({...capture,capture:{...capture.capture,image:{...image,blob:'owner/private'}}})).toBe(false)
    expect(validate({...capture,image_base64:'a'.repeat(1333337)})).toBe(false)
  })

  it('keeps ordinary owner question and tab fields out of the Private message contract', () => {
    const wire = fixtures.valid[0]
    const extended = ownerFixtures.valid.find(value => value.answer_to && value.tabs)
    expect(extended).toBeDefined()
    if (!extended) throw new Error('Missing ordinary owner message extension fixture')
    expect(ajv.getSchema(message.$id)(extended)).toBe(true)
    for (const fields of [{answer_to:extended.answer_to}, {tabs:extended.tabs},
      {answer_to:extended.answer_to,tabs:extended.tabs}]) {
      expect(validate({...wire,message:{...wire.message,...fields}})).toBe(false)
    }
  })
})
