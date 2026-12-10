import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeAffected } from '../../../scripts/ci/affected.mjs'

describe('affected Playwright suites in subdirectories', () => {
  const root = mkdtempSync(join(tmpdir(), 'affected-reader-'))
  const folder = 'tests/e2e/reader'
  const reader = folder + '/tools.spec.ts'
  const smoke = folder + '/smoke.spec.ts'
  const slow = folder + '/perf.spec.ts'
  mkdirSync(join(root, folder), { recursive: true })
  for (const path of [reader, smoke, slow]) writeFileSync(join(root, path), '')
  const map = { all: ['src/flags.ts'], ignore: [], groups: [], smoke: [smoke] }
  const perf = { e2e: [{ path: slow }] }
  const selected = (changed: string) => computeAffected({ root, changed: [changed], map, perf })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('selects a changed nested spec directly', () => {
    expect(selected(reader)).toMatchObject({ all: false, e2e: [reader] })
  })

  it('includes nested specs in an all-tests run and preserves smoke and perf exclusions', () => {
    expect(selected('src/flags.ts')).toMatchObject({ all: true, e2e: [reader] })
  })
})
