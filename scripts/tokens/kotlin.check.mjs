import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { renderKotlin } from './kotlin.mjs'

const source = process.env.LEMMA_DESIGN_TOKENS ?? 'src/ui/v7/design-tokens.json'
const tokens = JSON.parse(readFileSync(source, 'utf8'))

const aliases = {
  'trust.ai': 'status.info',
  'trust.ai-subtle': 'status.info-subtle',
  'trust.yours': 'action.bg',
  'trust.yours-subtle': 'selection.subtle',
  'trust.blocked': 'status.warning',
  'trust.blocked-subtle': 'status.warning-subtle',
  'trust.external-chrome': 'surface.sunken',
}

test('exports the design token aliases as getters on every palette', () => {
  assert.deepEqual(tokens.$extensions['lemma.trustAliases'], aliases)
  const output = renderKotlin(tokens)
  for (const getter of [
    '`trustAi`: Long get() = `statusInfo`',
    '`trustAiSubtle`: Long get() = `statusInfoSubtle`',
    '`trustYours`: Long get() = `actionBg`',
    '`trustYoursSubtle`: Long get() = `selectionSubtle`',
    '`trustBlocked`: Long get() = `statusWarning`',
    '`trustBlockedSubtle`: Long get() = `statusWarningSubtle`',
    '`trustExternalChrome`: Long get() = `surfaceSunken`',
  ]) {
    assert.ok(output.includes(getter), getter)
  }
})

test('each normal palette exports the current family overrides and every role', () => {
  const output = renderKotlin(tokens)
  const blocks = [...output.matchAll(/val `([^\x60]+)` = LemmaColors\(\n([\s\S]+?)\n {4}\)/g)]
  const themes = Object.entries(tokens.colourThemes)
  assert.equal(blocks.length, themes.length)
  for (const [index, [id, theme]] of themes.entries()) {
    const [, , block] = blocks[index]
    const entries = [...block.matchAll(/`[^\x60]+` = (0x[0-9A-F]{8})L,/g)].map(([, value]) => Number(value))
    const values = { ...tokens.raw[theme.mode], ...theme.raw }
    const expected = Object.keys(tokens.role).map((role) => {
      const rgba = values[role].$value.slice(1)
      return parseInt((rgba.slice(6) || 'ff') + rgba.slice(0, 6), 16)
    })
    assert.deepEqual(entries, expected, id)
  }
})

test('every theme exposes high contrast with the web contrast substitutions', () => {
  const output = renderKotlin(tokens)
  const blocks = [...output.matchAll(/val `([^\x60]+)HighContrast` = `\1`\.copy\(\n([\s\S]+?)\n {4}\)/g)]
  assert.equal(blocks.length, Object.keys(tokens.colourThemes).length)
  for (const [, id, block] of blocks) {
    assert.deepEqual(block.trim().split(/\n +/), [
      '`textSecondary` = `' + id + '`.`textPrimary`,',
      '`textTertiary` = `' + id + '`.`textPrimary`,',
      '`borderDefault` = `' + id + '`.`borderStrong`,',
    ])
  }
})

test('preserves fractional sp and rejects an unsupported colour or unknown alias', () => {
  const bad = structuredClone(tokens)
  bad.raw.day['surface.page'].$value = 'var(--page)'
  assert.throws(() => renderKotlin(bad), /warm-paper\/surface.page/)
  const unknown = structuredClone(tokens)
  unknown.$extensions['lemma.trustAliases']['trust.ai'] = 'unknown'
  assert.throws(() => renderKotlin(unknown), /Unknown role for trust.ai/)
  const output = renderKotlin(tokens)
  assert.ok(output.includes('const val `lead` = 19f'))
  const fractional = structuredClone(tokens)
  fractional.foundation.raw['type-lead'].$value = '1.03125rem'
  assert.ok(renderKotlin(fractional).includes('const val `lead` = 16.5f'))
  assert.ok(output.includes('const val `radiusXs` = 4f'))
  assert.ok(output.includes('const val `space20` = 80f'))
  assert.equal(output, renderKotlin(tokens))
})
