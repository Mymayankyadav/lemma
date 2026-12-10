import {expect, it} from 'vitest'
// @ts-expect-error CI runs this module as plain ESM.
import {parseJUnit} from '../../../scripts/ci/signatures.mjs'
// @ts-expect-error CI runs this module as plain ESM.
import {aggregate} from '../../../scripts/ci/calibrate.mjs'

const suite = (inner: string) => `<testsuites><testsuite name="repair.spec.ts">${inner}</testsuite></testsuites>`
const testCase = (name: string, content: string) => `<testcase name="${name}" classname="repair.spec.ts">${content}</testcase>`

it('reads a Playwright case status independently of the XML document it prints', () => {
  const stdout = '<system-out><![CDATA[<report><error message="Missing source title"/></report>]]></system-out>'
  const stderr = '<system-err><![CDATA[No omitted nodes: <skipped/>.]]></system-err>'
  const cases = parseJUnit(suite(testCase('reports a document', stdout + stderr)))
  expect(cases).toMatchObject([{name: 'reports a document', failed: false, skipped: false}])
  expect(aggregate(cases)).toMatchObject([{runs: 1, passRate: 1, quarantined: false}])
})

it('retains real failed, skipped and passing tests and their literal diagnostic characters', () => {
  const report = testCase('missing field', '<failure><![CDATA[Expected <title> & received literal &amp;]]></failure>')
    + testCase('requires fonts', '<skipped/>') + testCase('valid title', '')
  expect(parseJUnit(suite(report))).toMatchObject([
    {name: 'missing field', failed: true, message: 'Expected <title> & received literal &amp;'},
    {name: 'requires fonts', failed: false, skipped: true},
    {name: 'valid title', failed: false, skipped: false},
  ])
})
