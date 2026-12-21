import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {generateContracts} from '../../contracts/generate.mjs'
import descriptor from '../../contracts/v3/measure.schema.json' with {type: 'json'}
import fixtures from '../../contracts/v3/measure.fixtures.json' with {type: 'json'}

const Ajv = createRequire(import.meta.url)('ajv/dist/2020.js').default
test('OS-L75 descriptors have a closed v3 contract with no place for source records', () => {
  const validate = new Ajv({strict: true}).compile(descriptor)
  for (const row of fixtures.valid) assert.equal(validate(row), true, JSON.stringify(validate.errors))
  for (const row of fixtures.invalid) assert.equal(validate(row), false)
  const {ts, kotlin} = generateContracts()
  assert.equal(ts, readFileSync(new URL('../../src/contracts/index.ts', import.meta.url), 'utf8'))
  assert.match(ts, /export interface HabitMeasureDescriptor/)
  assert.match(kotlin, /data class HabitMeasureDescriptor/)
})
