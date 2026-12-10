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
    ['book.opf', `<package><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="dot" href="dot.png" media-type="image/png"/>${chapters.map(({ id }) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map(({ id }) => `<itemref idref="${id}"/>`).join('')}</spine></package>`],
    ['nav.xhtml', html(`<nav epub:type="toc"><ol>${toc}</ol></nav>`)],
    ...chapters.map(({ id, body }): [string, string] => [`${id}.xhtml`, html(body)]),
  ].map(([path, source]) => [path, new TextEncoder().encode(source)]))
  files.set('dot.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))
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

  it.each(['Var (X+Y)', 'Cov (X+Y, Z)'])('preserves a numbered function with operators inside its argument: %s', (expression) => {
    const doc = pdf(`1 Overview\n2 ${expression} (1)`)
    expect(target(doc, '(1)')).toMatchObject({ type: 'equation', text: `2 ${expression}` })
    expect(doc.references['§2']).toBeUndefined()
  })

  it.each(['5 of the 6 trials succeeded!', '3 + 3 = 3!'])('keeps an exclamatory numeric body line out of the heading tree: %s', (source) => {
    const doc = pdf('1 Overview\n' + source)
    expect(sections(doc.sections)).toHaveLength(1)
    expect(doc.sections[0].blocks[1]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: source }] })
  })

  it('matches the printed bookmark heading before interpreting earlier prose as an appendix alias', () => {
    const doc = pdf('1 Overview\nA new method\nproves the bound.\n2 New method\nDetails.', [
      { title: 'Overview', level: 0, page: 1 }, { title: 'New method', level: 0, page: 1 },
    ])
    expect(target(doc, '§2')).toMatchObject({ type: 'heading' })
    expect(doc.references['§A']).toBeUndefined()
    expect(doc.sections[0].blocks[1]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'A new method proves the bound.' }] })
    expect(doc.sections[1].blocks[1]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'Details.' }] })
  })

  it.each(['code', 'pre', 'script'])('preserves entities in a literal Markdown %s region', (tag) => {
    const source = `A <${tag}>&lt;span&gt; &#65;</${tag}> B`
    const doc = markdown(source)
    expect(doc.sections[0].blocks[0]).toMatchObject({ type: 'paragraph' })
    const paragraph = doc.sections[0].blocks[0] as Extract<ReaderBlock, { type: 'paragraph' }>
    expect(plainText(paragraph.content)).toBe(source)
  })

  it('keeps a mixed figure-wrapper anchor on its first visible paragraph', async () => {
    const doc = await epub([{ id: 'chapter', body: '<h1>Figures</h1><figure><div id="procedure"><p>Read the following steps carefully.</p><img src="dot.png"/></div><figcaption>Figure 1. Setup.</figcaption></figure><p><a href="#procedure">Read the steps.</a></p>' }])
    expect(target(doc, 'chapter.xhtml#procedure')).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'Read the following steps carefully.' }] })
    expect(target(doc, 'Fig. 1')).toMatchObject({ type: 'figure', image: 'dot.png' })
    expect(doc.references['chapter.xhtml#procedure']).not.toEqual(doc.references['Fig. 1'])
    expect(doc.warnings).toEqual([])
  })

  it.each([40, 44])('preserves the section after %s nested explicit LaTeX groups', (depth) => {
    const builder = new DocumentBuilder('latex')
    const source = String.raw`\section{Before}` + String.raw`\begingroup `.repeat(depth) + 'Inner' +
      String.raw`\endgroup `.repeat(depth) + String.raw`\section{After}\label{sec:after}After boundary.`
    buildLatex(builder, source, 'deep-groups.tex')
    const doc = builder.finish()
    expect(doc.sections.map(({ title }) => title)).toEqual(['Before', 'After'])
    expect(target(doc, 'sec:after')).toMatchObject({ type: 'heading' })
    expect(doc.sections[1].blocks[1]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'After boundary.' }] })
    expect(doc.warnings).toContain('LaTeX nesting limit reached.')
    expect(doc.warnings).not.toContain('Unclosed LaTeX group.')
  })

  it.each(['FFT (x+y)', 'Corr (X+Y, Z)', 'Var (X+log(Y))', 'Max (x + log(y))'].flatMap((expression) =>
    ['2', '1.2'].map((coefficient) => ({ expression, coefficient })),
  ))('preserves equation precedence for $coefficient $expression', ({ expression, coefficient }) => {
    const doc = pdf(`1 Overview\n${coefficient} ${expression} (1)`)
    expect(target(doc, '(1)')).toMatchObject({ type: 'equation', text: `${coefficient} ${expression}` })
    expect(doc.references['§' + coefficient]).toBeUndefined()
  })

  it.each([
    { exercise: true, steps: ['1. Stop the timer!', '2. Record the result!'] },
    { exercise: true, steps: ['1 Stop the timer!', '2 Record the result!'] },
    { exercise: false, steps: ['1. Stop!', '2. Record!'] },
  ])('keeps exclamatory numbered steps in their body: $steps', ({ exercise, steps }) => {
    const introduction = 'Exercise 1: Perform the following two steps.'
    const doc = pdf(['1 Overview', ...(exercise ? [introduction] : []), ...steps].join('\n'))
    expect(sections(doc.sections)).toHaveLength(1)
    const content = exercise
      ? (target(doc, 'Exercise 1') as Extract<ReaderBlock, { type: 'theorem' }>).blocks
      : doc.sections[0].blocks.slice(1)
    expect(content).toHaveLength(1)
    expect(content[0]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: [
      ...(exercise ? ['Perform the following two steps.'] : []), ...steps,
    ].join(' ') }] })
  })

  it.each([
    String.raw`\newcommand{\startlocal}{\begingroup}`,
    String.raw`\newcommand{\startlocal}[1]{{\begingroup #1}}`,
  ])('ignores an unused replacement while locating a deep explicit-group boundary: %s', (definition) => {
    const builder = new DocumentBuilder('latex')
    const source = String.raw`\section{Before}` + String.raw`\begingroup `.repeat(40) + definition +
      String.raw` Inside \endgroup \section{Recovered}\label{sec:recovered}Outside the innermost group. ` +
      String.raw`\endgroup`.repeat(39) + String.raw`\section{After}\label{sec:after}After all groups.`
    buildLatex(builder, source, 'deep-macro.tex')
    const doc = builder.finish()
    expect(doc.sections.map(({ title }) => title)).toEqual(['Before', 'Recovered', 'After'])
    expect(target(doc, 'sec:recovered')).toMatchObject({ type: 'heading' })
    expect(target(doc, 'sec:after')).toMatchObject({ type: 'heading' })
    expect(doc.sections[1].blocks[1]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'Outside the innermost group.' }] })
    expect(doc.warnings).toContain('LaTeX nesting limit reached.')
    expect(doc.warnings).not.toContain('Unclosed LaTeX group.')
  })
})
