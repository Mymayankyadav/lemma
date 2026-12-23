import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build, preview } from 'vite'
import type { InlineConfig, PreviewServer } from 'vite'
import type { ReaderFigureSpecV1 } from '../../src/contracts'

const fixtures: { valid: ReaderFigureSpecV1[] } = JSON.parse(
  readFileSync(new URL('../../contracts/v2/reader-figure.fixtures.json', import.meta.url), 'utf8'),
)

declare global {
  interface Window {
    showReaderFigure(data: unknown): { milliseconds: number; samples: number; length: number }
    updateReaderFigure(data: unknown): void
  }
}

test.describe('reader figure kit', () => {
  test.describe.configure({ mode: 'default' })
  test.use({ reducedMotion: 'no-preference' })
  const fixture = 'tests/e2e/fixtures/reader-figure/index.html'
  let output: string
  let server: PreviewServer | undefined
  let url: string

  test.beforeAll(async () => {
    output = await mkdtemp(join(tmpdir(), 'lemma-reader-figure-'))
    const config: InlineConfig = {
      configFile: false,
      publicDir: false,
      logLevel: 'error',
      build: { outDir: output, rollupOptions: { input: resolve(fixture) } },
      preview: { host: '127.0.0.1', port: 0 },
    }
    await build(config)
    server = await preview(config)
    const address = server.httpServer.address()
    if (!address || typeof address === 'string') throw new Error('The reader figure fixture has no HTTP port')
    url = 'http://127.0.0.1:' + address.port + '/' + fixture
  })

  test.afterAll(async () => {
    try {
      await server?.close()
    } finally {
      if (output) await rm(output, { recursive: true, force: true })
    }
  })

  async function open(page: Page, theme: 'light' | 'dark' = 'light') {
    await page.goto(url + '?theme=' + theme)
    await expect(page.getByRole('img', { name: 'The winding number' })).toBeVisible()
  }

  const slider = (page: Page) => page.getByRole('slider', { name: 'Curve progress' })
  const turns = (page: Page) => page.getByRole('status', { name: 'Turns' })
  const sliderValue = async (page: Page) => Number(await slider(page).getAttribute('aria-valuetext'))

  for (const theme of ['light', 'dark'] as const) {
    test('captures the winding reference in ' + theme, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await open(page, theme)
      await expect(page.getByRole('img', { name: 'The winding number' })).toHaveAccessibleDescription(fixtures.valid[0].description)
      await expect(page.getByRole('button', { name: 'Small loop' })).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('foreignObject .katex-html').first()).toBeVisible()
      await expect(page.locator('figure')).toHaveScreenshot('winding-' + theme + '.png', {
        animations: 'disabled', scale: 'css', maxDiffPixelRatio: 0.015,
      })
    })
  }

  test('keyboard controls the slider, both draggable points and winding presets', async ({ page }) => {
    await open(page)
    await slider(page).press('Home')
    await expect(turns(page)).toHaveText('0 turns')
    await slider(page).press('ArrowRight')
    expect(await sliderValue(page)).toBeGreaterThan(0)
    await slider(page).press('End')
    await expect(turns(page)).toHaveText('2 turns')

    for (const [label, count] of [['Outside', 0], ['Big loop', 1], ['Small loop', 2]] as const) {
      const chip = page.getByRole('button', { name: label })
      await chip.press('Enter')
      await expect(chip).toHaveAttribute('aria-pressed', 'true')
      await expect(turns(page)).toHaveText(count + (count === 1 ? ' turn' : ' turns'))
    }

    await slider(page).press('Home')
    const walker = page.getByRole('button', { name: 'Move along the curve' })
    await walker.focus()
    await page.keyboard.press('ArrowUp')
    expect(await sliderValue(page)).toBeCloseTo(Math.PI / 180)
    await expect(walker).toBeFocused()

    const origin = page.getByRole('button', { name: 'Move z₀' })
    const initial = await origin.getAttribute('style')
    await origin.focus()
    await page.keyboard.press('ArrowRight')
    await expect(origin).toBeFocused()
    expect(await origin.getAttribute('style')).not.toBe(initial)
    await expect(page.getByRole('button', { name: 'Small loop' })).toHaveAttribute('aria-pressed', 'false')
  })

  test('the slider keyboard reaches the next step or endpoint from on- and off-step values', async ({ page }) => {
    await open(page)
    const amount = page.getByRole('slider', { name: 'Amount' })
    for (const [initial, key, expected, step = '0.5', min = '0', initialText = initial] of [
      ['0.8', 'ArrowRight', '1'],
      ['0.6', 'ArrowLeft', '0.5'],
      ['0.4', 'ArrowUp', '0.5'],
      ['0.2', 'ArrowDown', '0'],
      ['0.2', 'Home', '0'],
      ['0.8', 'End', '1'],
      ['0.96', 'ArrowRight', '1', '0.3'],
      ['0.3', 'ArrowRight', '0.4', '0.1'],
      ['0', 'ArrowRight', '0.1', '0.1', '-0.3'],
      ['0', 'ArrowLeft', '-0.3', '0.3', '-0.9'],
      ['0.47', 'ArrowRight', '0.57', '0.1', '0.17'],
      ['0.28', 'ArrowLeft', '0.13', '0.15', '-0.17'],
      ['0.1+0.2', 'ArrowLeft', '0.2', '0.1', '0', '0.3'],
      ['0.7-0.4', 'ArrowRight', '0.4', '0.1', '0', '0.3'],
      ['0.8-0.5', 'ArrowLeft', '0.2', '0.1', '-0.2', '0.3'],
      ['0.1+0.2-0.3', 'ArrowLeft', '-0.1', '0.1', '-0.1', '5.5511151e-17'],
      ['0.299', 'ArrowRight', '0.3', '0.1'],
    ]) {
      await page.evaluate(spec => window.showReaderFigure(spec), {
        ...fixtures.valid[2],
        parameters: [{ id: 'amount', label: 'Amount', min, max: '1', step, initial }],
      })
      await expect(amount).toHaveAttribute('aria-valuetext', initialText)
      await amount.press(key)
      await expect(amount).toHaveAttribute('aria-valuetext', expected)
    }
  })

  test('opposite slider arrows return to the same decimal tick', async ({ page }) => {
    await open(page)
    const amount = page.getByRole('slider', { name: 'Amount' })
    const start = page.getByRole('button', { name: 'Start tick' })
    const next = page.getByRole('button', { name: 'Next tick' })
    let seed = 3101
    function sample(limit: number) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor(seed / 2 ** 32 * limit)
    }
    const cases = [[17, 10, 3, 2], ...Array.from({ length: 24 }, () => [
      sample(401) - 200, sample(99) + 1, sample(11), sample(6) + 1,
    ])]
    for (const [minimum, spacing, index, decimals] of cases) {
      const decimal = (units: number) => (units / 10 ** decimals).toFixed(decimals)
      const initial = decimal(minimum + index * spacing)
      const following = decimal(minimum + (index + 1) * spacing)
      await page.evaluate(spec => window.showReaderFigure(spec), {
        ...fixtures.valid[2],
        parameters: [{ id: 'amount', label: 'Amount', min: decimal(minimum), max: decimal(minimum + 12 * spacing),
          step: decimal(spacing), initial }],
        chips: [
          { label: 'Start tick', values: [{ parameter: 'amount', value: initial }] },
          { label: 'Next tick', values: [{ parameter: 'amount', value: following }] },
        ],
      })
      await expect(start).toHaveAttribute('aria-pressed', 'true')
      await amount.press('ArrowRight')
      await expect(amount).toHaveValue(String(index + 1))
      await expect(next).toHaveAttribute('aria-pressed', 'true')
      await amount.press('ArrowLeft')
      await expect(amount).toHaveValue(String(index))
      await expect(start).toHaveAttribute('aria-pressed', 'true')
    }
  })

  test('slider arrows advance by one tick on a dense decimal range', async ({ page }) => {
    await open(page)
    await page.evaluate(spec => window.showReaderFigure(spec), {
      ...fixtures.valid[2],
      parameters: [{ id: 'amount', label: 'Amount', min: '-3', max: '1',
        step: '0.0000000000000005', initial: '-0.78' }],
      chips: [
        { label: 'Start tick', values: [{ parameter: 'amount', value: '-0.78' }] },
        { label: 'Next tick', values: [{ parameter: 'amount', value: '-0.7799999999999995' }] },
      ],
    })
    const amount = page.getByRole('slider', { name: 'Amount' })
    const start = page.getByRole('button', { name: 'Start tick' })
    const next = page.getByRole('button', { name: 'Next tick' })
    await expect(start).toHaveAttribute('aria-pressed', 'true')
    await expect(amount).toHaveAttribute('aria-valuetext', '-0.78')
    await amount.press('ArrowRight')
    await expect(next).toHaveAttribute('aria-pressed', 'true')
    await expect(amount).toHaveAttribute('aria-valuetext', '-0.7799999999999995')
    await amount.press('ArrowLeft')
    await expect(start).toHaveAttribute('aria-pressed', 'true')
    await expect(amount).toHaveAttribute('aria-valuetext', '-0.78')
  })

  for (const range of [
    { min: '20000000000', max: '20000000000.001', step: '0.000001' },
    { min: '1', max: '1.000000000000001', step: '0.0000000000000001' },
  ]) {
    test('slider arrows pass coincident decimal stops at ' + range.min, async ({ page }) => {
      await open(page)
      await page.evaluate(spec => window.showReaderFigure(spec), {
        ...fixtures.valid[2], parameters: [{ ...range, id: 'amount', label: 'Amount', initial: range.min }],
      })
      const amount = page.getByRole('slider', { name: 'Amount' })
      const values = [Number(await amount.getAttribute('aria-valuetext'))]
      const indices = [Number(await amount.inputValue())]
      for (let n = 0; n < 4; n++) {
        await amount.press('ArrowRight')
        const value = Number(await amount.getAttribute('aria-valuetext'))
        const index = Number(await amount.inputValue())
        expect(value).toBeGreaterThan(values.at(-1)!)
        expect(index).toBeGreaterThan(indices.at(-1)!)
        values.push(value)
        indices.push(index)
      }
      for (let n = values.length - 2; n >= 0; n--) {
        await amount.press('ArrowLeft')
        expect(Number(await amount.getAttribute('aria-valuetext'))).toBe(values[n])
        await expect(amount).toHaveValue(String(indices[n]))
      }
      await amount.press('End')
      expect(Number(await amount.getAttribute('aria-valuetext'))).toBe(Number(range.max))
      await amount.press('Home')
      await expect(amount).toHaveValue('0')
    })
  }

  test('free point arrows move from a large offset with a sub-ULP snap', async ({ page }) => {
    await open(page)
    const base = fixtures.valid[2]
    await page.evaluate(spec => window.showReaderFigure(spec), {
      ...base,
      view_box: { x_min: '20000000000', x_max: '20000000000.001', y_min: '-0.0005', y_max: '0.0005' },
      elements: [{ ...base.elements[0], position: { kind: 'xy', x: '20000000000', y: '0' },
        drag: { kind: 'free', snap: '0.000001' } }],
    })
    const point = page.getByRole('button', { name: 'Origin' })
    const left = () => point.evaluate(element => Number.parseFloat(element.style.left))
    expect(await left()).toBe(0)
    let previous = 0
    for (let n = 0; n < 4; n++) {
      await point.press('ArrowRight')
      expect(await left()).toBeGreaterThan(previous)
      previous = await left()
    }
    for (let n = 0; n < 4; n++) await point.press('ArrowLeft')
    expect(await left()).toBe(0)
  })

  test('the default reciprocal curve does not draw across its pole', async ({ page }) => {
    await open(page)
    await page.evaluate(spec => window.showReaderFigure(spec), {
      ...fixtures.valid[2], view_box: { x_min: '-1', x_max: '1', y_min: '-10', y_max: '10' },
      elements: [{ kind: 'function', id: 'pole', y: '1/t', domain: { min: '-1', max: '1' } }],
    })
    const path = await page.locator('svg > path').getAttribute('d')
    expect(path?.match(/M/g)).toHaveLength(2)
    expect(path?.match(/[ML]/g)).toHaveLength(256)
  })

  test('slider arrows visit a full step before a nearby decimal endpoint', async ({ page }) => {
    await open(page)
    await page.evaluate(spec => window.showReaderFigure(spec), {
      ...fixtures.valid[2],
      parameters: [{ id: 'amount', label: 'Amount', min: '0', max: '20000.000001', step: '20000', initial: '0' }],
      chips: [
        { label: 'Full step', values: [{ parameter: 'amount', value: '20000' }] },
        { label: 'Endpoint', values: [{ parameter: 'amount', value: '20000.000001' }] },
      ],
    })
    const amount = page.getByRole('slider', { name: 'Amount' })
    const fullStep = page.getByRole('button', { name: 'Full step' })
    const endpoint = page.getByRole('button', { name: 'Endpoint' })
    await amount.press('ArrowRight')
    await expect(fullStep).toHaveAttribute('aria-pressed', 'true')
    await amount.press('ArrowRight')
    await expect(endpoint).toHaveAttribute('aria-pressed', 'true')
    await amount.press('ArrowLeft')
    await expect(fullStep).toHaveAttribute('aria-pressed', 'true')
  })

  test('pointer drags the reference point with snapping and the walker along the curve', async ({ page }) => {
    await open(page)
    await slider(page).press('End')
    await page.getByRole('button', { name: 'Big loop' }).click()
    const plot = (await page.locator('.reader-figure__plot').boundingBox())!
    const origin = (await page.getByRole('button', { name: 'Move z₀' }).boundingBox())!
    const x = origin.x + origin.width / 2
    const y = origin.y + origin.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - plot.width / 7.33, y + 0.5, { steps: 4 })
    await page.mouse.up()
    await expect(page.getByRole('button', { name: 'Small loop' })).toHaveAttribute('aria-pressed', 'true')
    await expect(turns(page)).toHaveText('2 turns')

    await slider(page).press('Home')
    const walker = (await page.getByRole('button', { name: 'Move along the curve' }).boundingBox())!
    await page.mouse.move(walker.x + walker.width / 2, walker.y + walker.height / 2)
    await page.mouse.down()
    await page.mouse.move(plot.x + (2.23 / 7.33) * plot.width, plot.y + (0.94 / 3.88) * plot.height, { steps: 6 })
    await page.mouse.up()
    expect(await sliderValue(page)).toBeCloseTo(Math.PI / 2, 1)
  })

  test('dragging the focused walker at a shared center leaves z₀ in place', async ({ page }) => {
    await open(page)
    await slider(page).press('Home')
    const origin = page.getByRole('button', { name: 'Move z₀' })
    const walker = page.getByRole('button', { name: 'Move along the curve' })
    const plot = (await page.locator('.reader-figure__plot').boundingBox())!
    const start = (await origin.boundingBox())!
    const end = (await walker.boundingBox())!
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 4 })
    await page.mouse.up()
    await page.keyboard.press('Tab')
    await expect(walker).toBeFocused()
    const originBefore = await origin.getAttribute('style')
    const walkerBefore = await walker.getAttribute('style')
    const shared = (await walker.boundingBox())!
    const sharedOrigin = (await origin.boundingBox())!
    expect(sharedOrigin.x).toBeCloseTo(shared.x, 4)
    expect(sharedOrigin.y).toBeCloseTo(shared.y, 4)
    await page.mouse.move(shared.x + shared.width / 2, shared.y + shared.height / 2)
    await page.mouse.down()
    await page.mouse.move(plot.x + (2.23 / 7.33) * plot.width, plot.y + (0.94 / 3.88) * plot.height, { steps: 6 })
    await page.mouse.up()
    expect(await sliderValue(page)).toBeCloseTo(Math.PI / 2, 1)
    expect(await walker.getAttribute('style')).not.toBe(walkerBefore)
    await expect(origin).toHaveAttribute('style', originBefore!)
  })

  test('Play pauses, resumes and reaches the final winding value', async ({ page }) => {
    await page.clock.install()
    await open(page)
    await slider(page).press('Home')
    await page.getByRole('button', { name: 'Play' }).click()
    await page.clock.runFor(640)
    const beforeRefresh = await sliderValue(page)
    expect(beforeRefresh).toBeGreaterThan(0)
    expect(beforeRefresh).toBeLessThan(2 * Math.PI)
    await page.evaluate(({ view_box, ...spec }) => window.updateReaderFigure({ view_box, ...spec }), fixtures.valid[0])
    await page.clock.runFor(100)
    expect(await sliderValue(page)).toBeGreaterThan(beforeRefresh)
    await page.getByRole('button', { name: 'Pause' }).click()
    const paused = await sliderValue(page)
    await page.clock.runFor(500)
    expect(await sliderValue(page)).toBe(paused)
    await page.getByRole('button', { name: 'Play' }).click()
    await page.clock.runFor(4600)
    await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled()
    await expect(turns(page)).toHaveText('2 turns')
  })

  test('a reduced-motion preference stops Play and leaves manual controls available', async ({ page }) => {
    await page.clock.install()
    await open(page)
    await slider(page).press('Home')
    await page.getByRole('button', { name: 'Play' }).click()
    await page.clock.runFor(400)
    await expect(page.getByRole('button', { name: 'Pause' })).toBeEnabled()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.getByRole('button', { name: 'Play' })).toBeDisabled()
    const paused = await sliderValue(page)
    await page.clock.runFor(800)
    expect(await sliderValue(page)).toBe(paused)
    await slider(page).press('ArrowRight')
    expect(await sliderValue(page)).toBeGreaterThan(paused)
  })

  test('mounts and lays out a 2000-sample curve in under 16 ms in Chromium', async ({ page }) => {
    await open(page)
    const base = fixtures.valid[2]
    const spec = {
      ...base, view_box: { x_min: '-7', x_max: '7', y_min: '-2', y_max: '2' },
      elements: [{ kind: 'function', id: 'sine', domain: { min: '-2*pi', max: '2*pi' }, y: 'sin(t)*cos(2*t)', samples: 2000 }],
    }
    await page.bringToFront()
    const results = await page.evaluate(async spec => {
      for (let i = 0; i < 3; i++) window.showReaderFigure(spec)
      const results = []
      for (let i = 0; i < 11; i++) {
        await new Promise(requestAnimationFrame)
        results.push(window.showReaderFigure(spec))
      }
      return results
    }, spec)
    expect(results.every(({ samples, length }) => samples === 2000 && length > 10)).toBe(true)
    const times = results.map(({ milliseconds }) => milliseconds).sort((a, b) => a - b)
    console.log('2000 samples: median Chromium mount and layout ' + times[5].toFixed(2) + ' ms')
    expect(times[5]).toBeLessThan(16)
  })
})
