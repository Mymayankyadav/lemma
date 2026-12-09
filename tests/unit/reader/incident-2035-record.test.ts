import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('records the Ready and verified outcome of #2036 after the builder hand-off', () => {
  const record = readFileSync('docs/current/incident-2035.md', 'utf8')
  const pr = 'https://github.com/Mymayankyadav/lemma/pull/2036'

  expect(record).not.toMatch(/this PR is not Ready|remaining verification on an environment/i)
  expect(record).toContain(pr + '#issuecomment-7484503207') // Ready for the reviewed head
  expect(record).toContain(pr + '#issuecomment-7484975403') // independent red/green run
  expect(record).toContain('f73629a9b7d8383578403eb5ab09cc874dba9a99')
  expect(record).toContain('a1a8d3a8abce1d8c4007dbdb293a333f5f7bac1e')
})
