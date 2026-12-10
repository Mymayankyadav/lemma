import { describe, expect, it } from 'vitest'
import { DocumentBuilder, plainText } from '../../../src/reader/doc/document'
import { buildLatex } from '../../../src/reader/doc/latex'
import { buildMarkdown } from '../../../src/reader/doc/markdown'
import { buildPdf } from '../../../src/reader/doc/pdf'
import { buildEpub } from '../../../src/reader/doc/epub'
import { readEpubMarkup } from '../../../src/reader/doc/epub-dom'
import type { ReaderBlock, ReaderDocument, ReaderSection } from '../../../src/reader/doc/types'

function sections(items: ReaderSection[]): ReaderSection[] {
  return items.flatMap((section) => [section, ...sections(section.children)])
}
function blocks(items: ReaderBlock[]): ReaderBlock[] {
  return items.flatMap((block) => [block,
    ...('blocks' in block && block.blocks ? blocks(block.blocks) : []),
    ...(block.type === 'list' ? block.items.flatMap(blocks) : []),
  ])
}
const allBlocks = (doc: ReaderDocument) => sections(doc.sections).flatMap((section) => blocks(section.blocks))
function target(doc: ReaderDocument, key: string) {
  expect(doc.references[key], key).toBeDefined()
  return allBlocks(doc).find((block) => block.id === doc.references[key].blockId)!
}
function pdf(body: string, outline: { title: string; level: number; page: number }[] = []) {
  const builder = new DocumentBuilder('pdf')
  buildPdf({ pageCount: 1, hasText: true, outline, pages: [{ page: 1, label: '1', body }] }, builder)
  return builder.finish()
}
function markdown(source: string) {
  const builder = new DocumentBuilder('markdown')
  buildMarkdown(source, builder)
  return builder.finish()
}
async function epub(chapters: { id: string; body: string }[], toc = '') {
  const html = (body: string) => `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>${body}</body></html>`
  const files = new Map([
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['book.opf', `<package><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${chapters.map(({ id }) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map(({ id }) => `<itemref idref="${id}"/>`).join('')}</spine></package>`],
    ['nav.xhtml', html(`<nav epub:type="toc"><ol>${toc}</ol></nav>`)],
    ...chapters.map(({ id, body }): [string, string] => [`${id}.xhtml`, html(body)]),
  ].map(([path, source]) => [path, new TextEncoder().encode(source)]))
  const builder = new DocumentBuilder('epub')
  await buildEpub(files, builder, readEpubMarkup)
  return builder.finish()
}

describe('BUG2110 self-review regressions', () => {
  it.each(['Introduction', '2 Introduction'])('retains explicit chapter bookmark metadata over printed %s', (printed) => {
    const doc = pdf(printed, [{ title: 'Chapter 2 Introduction', level: 0, page: 1 }])
    expect(doc.sections[0]).toMatchObject({ kind: 'chapter', title: 'Introduction', number: '2' })
    expect(target(doc, 'Chapter 2')).toMatchObject({ type: 'heading' })
    expect(doc.references['Chapter 2']).toEqual(doc.references['§2'])
  })

  it.each(['Var (X) = 4', 'Cov (X, Y) = 0'])('keeps a numbered %s expression out of heading detection', (expression) => {
    const doc = pdf(`1 Overview\n2 ${expression} (1)`)
    expect(target(doc, '(1)')).toMatchObject({ type: 'equation', text: `2 ${expression}` })
    expect(doc.references['§2']).toBeUndefined()
  })

  it.each(['epub:type="footnote"', 'role="doc-footnote"'])('preserves paragraph footnotes marked with %s', async (attribute) => {
    const doc = await epub([{ id: 'chapter', body: `<h1>Notes</h1><p id="first" ${attribute}>A note.</p><aside id="second" role="doc-footnote">Another note.</aside>` }])
    expect(allBlocks(doc).filter((block) => block.type === 'footnote').map(({ number }) => number)).toEqual(['1', '2'])
    expect(target(doc, 'chapter.xhtml#first')).toMatchObject({ type: 'footnote', number: '1' })
    expect(target(doc, 'chapter.xhtml#second')).toMatchObject({ type: 'footnote', number: '2' })
  })

  it('finishes a pending chapter heading before a paragraph containing a display', async () => {
    const doc = await epub([{ id: 'chapter', body: '<p><math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mi>x</mi></math></p><h1 id="methods">Methods</h1><p>Text.</p>' }],
      '<li><a href="chapter.xhtml">First chapter</a></li>')
    expect(doc.sections[0].blocks.map(({ type }) => type)).toEqual(['heading', 'equation'])
    expect(plainText((doc.sections[0].blocks[0] as Extract<ReaderBlock, { type: 'heading' }>).content)).toBe('First chapter')
    expect(doc.sections[0].children).toHaveLength(1)
    expect(doc.sections[0].children[0].title).toBe('Methods')
    expect(doc.references['chapter.xhtml#methods']).not.toEqual(doc.references['chapter.xhtml'])
  })

  it('does not duplicate a linked TOC parent whose spine file follows its child', async () => {
    const doc = await epub([
      { id: 'child', body: '<h1 id="intro">Introduction</h1><p>Child text.</p>' },
      { id: 'parent', body: '<h1>Part I</h1><p>Parent text.</p>' },
    ], '<li><a href="parent.xhtml">Part I</a><ol><li><a href="child.xhtml#intro">Introduction</a></li></ol></li>')
    const headings = allBlocks(doc).filter((block) => block.type === 'heading').map(({ content }) => plainText(content))
    expect(headings).toEqual(['Introduction', 'Part I'])
    const part = sections(doc.sections).find(({ title }) => title === 'Part I')!
    const introduction = sections(doc.sections).find(({ title }) => title === 'Introduction')!
    expect(part.blocks[1]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'Parent text.' }] })
    expect(introduction.blocks[1]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'Child text.' }] })
    expect(doc.references['parent.xhtml'].sectionId).toBe(part.id)
    expect(doc.references['child.xhtml#intro'].sectionId).toBe(introduction.id)
  })

  it.each(['<https://example.org/?x=1&amp;y=2>', 'https://example.org/?x=1&amp;y=2'])('preserves the literal URL label in autolink %s', (source) => {
    const doc = markdown(source)
    const paragraph = doc.sections[0].blocks[0]
    expect(paragraph.type).toBe('paragraph')
    if (paragraph.type !== 'paragraph') throw new Error('Missing URL paragraph')
    const link = paragraph.content[0]
    expect(link.type).toBe('link')
    if (link.type !== 'link') throw new Error('Missing autolink')
    expect(link.href).toBe('https://example.org/?x=1&amp;y=2')
    expect(plainText(link.content)).toBe(link.href)
  })

  it.each(['&#00000000065;', '&#x00000041;'])('keeps an overlong numeric character reference literal: %s', (reference) => {
    const doc = markdown(`Value ${reference}; valid &#0000065; &#x000041;`)
    const paragraph = doc.sections[0].blocks[0]
    expect(paragraph.type).toBe('paragraph')
    if (paragraph.type !== 'paragraph') throw new Error('Missing entity paragraph')
    expect(plainText(paragraph.content)).toBe(`Value ${reference}; valid A A`)
  })

  it('keeps pending prose in order at the LaTeX brace nesting limit', () => {
    const builder = new DocumentBuilder('latex')
    buildLatex(builder, 'Before ' + '{'.repeat(40) + 'Middle' + '}'.repeat(40) + ' After', 'nested.tex')
    const doc = builder.finish()
    const paragraphs = allBlocks(doc).filter((block) => block.type === 'paragraph')
    expect(paragraphs).toHaveLength(1)
    expect(plainText(paragraphs[0].content)).toBe('Before Middle After')
    expect(doc.warnings).toContain('LaTeX nesting limit reached.')
  })
})
