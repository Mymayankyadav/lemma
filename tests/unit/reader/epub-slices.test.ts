import { expect, it } from 'vitest'
import { readEpubMarkup } from '../../../src/reader/doc/epub-dom'
import { EPUB_MARKUP_CHARS } from '../../../src/reader/doc/epub-markup'
import type { EpubNode } from '../../../src/reader/doc/epub-markup'
import { readEpubEntry } from '../../../src/reader/doc/epub-slices'

function elements(node: EpubNode): EpubNode[] {
  return [node, ...node.children.flatMap((child) => (typeof child === 'string' ? [] : elements(child)))]
}

it('sanitizes bounded slices and restores nesting, entities, and MathML across slices', async () => {
  const lines = 'source line\n'.repeat(3500) + 'end &amp; résumé'
  const formula = '<mn>2</mn>'.repeat(380)
  const paragraphs = '<p><em>A sample.</em> Text.</p>'.repeat(1500)
  const source =
    '<html xmlns="http://www.w3.org/1999/xhtml"><body><section id="chapter">' +
    '<h1>Heading</h1><pre id="code">' +
    lines +
    '</pre>' +
    paragraphs +
    '<p data-lemma-epub-slice="123" id="formula"><m:math xmlns:m="http://www.w3.org/1998/Math/MathML"><m:mrow>' +
    formula.replace(/<(\/?)mn>/g, '<$1m:mn>') +
    '</m:mrow><m:mtext><b xmlns="http://www.w3.org/1999/xhtml">Bold</b></m:mtext></m:math></p>' +
    '<p id="safe" onclick="ignored()">Content<script><![CDATA[const tag = "</script>"; const value = "UNWANTED";]]></script> after a script.</p>' +
    '</section></body></html>'

  const sizes: number[] = []
  const warnings: string[] = []
  const result = await readEpubEntry(
    'html',
    source,
    (kind, slice, marker) => {
      sizes.push(slice.length)
      return readEpubMarkup(kind, slice, marker)
    },
    (warning) => warnings.push(warning),
  )

  expect(sizes.length).toBeGreaterThan(10)
  expect(Math.max(...sizes)).toBeLessThanOrEqual(EPUB_MARKUP_CHARS)
  expect(warnings).toEqual([])
  expect(result.truncated).toBe(false)
  const tree = elements(result.root!)
  expect(tree.filter((node) => node.attrs.id === 'chapter')).toHaveLength(1)
  expect(tree.filter((node) => node.tag === 'p')).toHaveLength(1502)
  expect(tree.find((node) => node.attrs.id === 'code')!.children.join('')).toBe(lines.replace('&amp;', '&'))
  const math = tree.find((node) => node.tag === 'math')!
  expect(math.mathml).toContain('<mrow>' + formula + '</mrow>')
  const restored = new DOMParser().parseFromString(math.mathml!, 'application/xml')
  expect(restored.getElementsByTagName('b')[0]?.namespaceURI).toBe('http://www.w3.org/1999/xhtml')
  expect(tree.find((node) => node.attrs.id === 'safe')).toMatchObject({ children: ['Content after a script.'] })
  expect(JSON.stringify(result)).not.toMatch(/onclick|UNWANTED|"sliceId"/)
})

it('keeps a removed EPUB ID as data and keeps it out of serialized MathML', async () => {
  const result = await readEpubEntry(
    'html',
    '<html><body><math id="title" display="block"><mi>x</mi></math></body></html>',
    readEpubMarkup,
    () => {},
  )
  const math = elements(result.root!).find((node) => node.tag === 'math')
  expect(math?.sourceId).toBe('title')
  expect(math?.attrs.id).toBeUndefined()
  expect(math?.mathml).toContain('<mi>x</mi>')
  expect(math?.mathml).not.toContain('id="title"')
})

it('bounds package XML parsing while preserving the ordered manifest', async () => {
  const items = Array.from({ length: 900 }, (_, i) => '<item id="ref-' + i + '" href="c' + i + '.xhtml"/>')
  const warnings: string[] = []
  const inputs: string[] = []
  const result = await readEpubEntry(
    'xml',
    '<package><manifest>' + items.join('') + '</manifest></package>',
    (kind, source, marker) => {
      inputs.push(source)
      return readEpubMarkup(kind, source, marker)
    },
    (warning) => warnings.push(warning),
  )
  expect(inputs.length).toBeGreaterThan(1)
  expect(inputs.every((source) => source.length <= EPUB_MARKUP_CHARS)).toBe(true)
  expect(
    elements(result.root!)
      .filter((node) => node.tag === 'item')
      .map((node) => node.attrs.id),
  ).toEqual(items.map((_, i) => 'ref-' + i))
  expect(warnings).toEqual([])
})

it('keeps body attributes when the head spans several slices', async () => {
  const metadata = '<meta name="description" content="' + 'x'.repeat(4500) + '"/>'
  const warnings: string[] = []
  const result = await readEpubEntry(
    'html',
    '<html><head>' + metadata.repeat(4) + '</head><body id="start"><h1>Chapter</h1></body></html>',
    readEpubMarkup,
    (warning) => warnings.push(warning),
  )
  expect(result.root).toMatchObject({
    tag: 'body',
    attrs: { id: 'start' },
    children: [{ tag: 'h1' }],
  })
  expect(result.root?.sliceId).toBeUndefined()
  expect(warnings).toEqual([])
})

it('preserves one newline when a CRLF pair crosses a slice boundary', async () => {
  const before = 'Z'.repeat(16231)
  const after = 'Y'.repeat(500)
  const source =
    '<html xmlns="http://www.w3.org/1999/xhtml"><body><pre>' + before + '\r\n' + after + '</pre></body></html>'
  const sizes: number[] = []
  const warnings: string[] = []
  const result = await readEpubEntry(
    'html',
    source,
    (kind, slice, marker) => {
      sizes.push(slice.length)
      return readEpubMarkup(kind, slice, marker)
    },
    (warning) => warnings.push(warning),
  )
  expect(sizes).toHaveLength(2)
  expect(
    elements(result.root!)
      .find((node) => node.tag === 'pre')
      ?.children.join(''),
  ).toBe(before + '\n' + after)
  expect(warnings).toEqual([])
})
