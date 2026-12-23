import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { buildLatex } from '../../../src/reader/doc/latex'
import { buildMarkdown } from '../../../src/reader/doc/markdown'
import { buildPdf } from '../../../src/reader/doc/pdf'
import { DocumentBuilder, plainText } from '../../../src/reader/doc/document'
import { buildEpub } from '../../../src/reader/doc/epub'
import { readEpubMarkup } from '../../../src/reader/doc/epub-dom'
import type { ReaderBlock, ReaderDocument, ReaderInline, ReaderSection } from '../../../src/reader/doc'

function sections(items: ReaderSection[]): ReaderSection[] {
  return items.flatMap((section) => [section, ...sections(section.children)])
}

function blocks(items: ReaderBlock[]): ReaderBlock[] {
  return items.flatMap((block) => [
    block,
    ...('blocks' in block && block.blocks ? blocks(block.blocks) : []),
    ...(block.type === 'list' ? block.items.flatMap(blocks) : []),
  ])
}

const allBlocks = (doc: ReaderDocument) => sections(doc.sections).flatMap((section) => blocks(section.blocks))
function inlines(items: ReaderInline[]): ReaderInline[] {
  return items.flatMap((item) => [item, ...('content' in item && item.content ? inlines(item.content) : [])])
}
const allInlines = (doc: ReaderDocument) => allBlocks(doc).flatMap((block) =>
  'content' in block ? inlines(block.content) : block.type === 'figure' ? inlines(block.caption) : [],
)
function target(doc: ReaderDocument, key: string) {
  expect(doc.references[key], key).toBeDefined()
  return allBlocks(doc).find((block) => block.id === doc.references[key].blockId)!
}
const latex = (body: string, preamble = '') => {
  const builder = new DocumentBuilder('latex')
  buildLatex(builder, String.raw`\documentclass{article}` + preamble + String.raw`\begin{document}` + body + String.raw`\end{document}`, 'bug-2110.tex')
  return builder.finish()
}
const markdown = (source: string) => {
  const builder = new DocumentBuilder('markdown')
  buildMarkdown(source, builder)
  return builder.finish()
}
const pdf = (body: string, outline: { title: string; level: number; page: number }[] = []) => {
  const builder = new DocumentBuilder('pdf')
  buildPdf({ pageCount: 1, hasText: true, outline, pages: [{ page: 1, label: '1', body }] }, builder)
  return builder.finish()
}

async function epub(chapters: { id: string; body: string; auxiliary?: boolean }[], toc: string) {
  const xml = (body: string) => `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>${body}</body></html>`
  const text = new Map([
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['book.opf', `<package><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${chapters.map(({ id }) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map(({ id, auxiliary }) => `<itemref idref="${id}"${auxiliary ? ' linear="no"' : ''}/>`).join('')}</spine></package>`],
    ['nav.xhtml', xml(`<nav epub:type="toc"><ol>${toc}</ol></nav>`)],
    ...chapters.map(({ id, body }): [string, string] => [`${id}.xhtml`, xml(body)]),
  ])
  const files = new Map([...text].map(([path, source]) => [path, new TextEncoder().encode(source)]))
  files.set('dot.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))
  const builder = new DocumentBuilder('epub')
  await buildEpub(files, builder, readEpubMarkup)
  return builder.finish()
}

describe('BUG2110 LaTeX Harden notes', () => {
  it('restores macro bindings after explicit groups, including nested inline groups', async () => {
    const doc = await latex(String.raw`$\quantity$ \begingroup\renewcommand{\quantity}{z}$\quantity$\endgroup $\quantity$
\textbf{$\quantity$\begingroup\renewcommand{\quantity}{w}$\quantity$\endgroup$\quantity$}`,
    String.raw`\newcommand{\quantity}{x}`)
    const math = allInlines(doc).filter((item) => item.type === 'math')
    const values = math.map(({ tex }) => {
      const node = document.createElement('div')
      node.innerHTML = katex.renderToString(tex, { macros: doc.macros, output: 'mathml', throwOnError: true })
      return node.querySelector('mi')?.textContent
    })
    expect(values).toEqual(['x', 'z', 'x', 'x', 'w', 'x'])
    expect(doc.warnings).toEqual([])
  })

  it('parses displays and labels inside brace groups and counts their display allowance', async () => {
    const doc = await latex(String.raw`Before {inline} after.

{\begin{equation}\label{eq:group}x=1\end{equation}}`)
    expect(target(doc, 'eq:group')).toMatchObject({ type: 'equation', number: '1', tex: 'x=1' })
    expect(doc.sections[0].blocks[0]).toMatchObject({ type: 'paragraph', content: expect.any(Array) })
    expect(plainText((doc.sections[0].blocks[0] as Extract<ReaderBlock, { type: 'paragraph' }>).content)).toBe('Before inline after.')
    expect(doc.sections[0].minutes.original).toBe(doc.sections[0].words / 200 + 0.5)
    expect(doc.warnings).toEqual([])
  })

  it('restores the theorem label context after a nested numbered display', async () => {
    const doc = await latex(String.raw`\begin{equation}a=0\end{equation}
\begin{thm}\begin{equation}\label{eq:inside}x=1\end{equation}\label{thm:after}\end{thm}
\ref{thm:after}, \autoref{thm:after}, \eqref{eq:inside}`,
    String.raw`\newtheorem{thm}{Theorem}`)
    expect(target(doc, 'thm:after')).toMatchObject({ type: 'theorem', number: '1' })
    expect(target(doc, 'eq:inside')).toMatchObject({ type: 'equation', number: '2' })
    expect(allInlines(doc).filter((item) => item.type === 'reference').map(({ text }) => text))
      .toEqual(['1', 'Theorem 1', '(2)'])
  })

  it.each(['notag', 'nonumber'])('does not advance a suppressed multline counter with \\%s', async (command) => {
    const doc = await latex(String.raw`\begin{multline}a+b\\=c` + '\\' + command + String.raw`\end{multline}
\begin{equation}\label{eq:next}x=1\end{equation}`)
    const equations = allBlocks(doc).filter((block) => block.type === 'equation')
    expect(equations[0].number).toBeUndefined()
    expect(equations[0].rows?.every((row) => row.number === undefined)).toBe(true)
    expect(target(doc, 'eq:next')).toMatchObject({ type: 'equation', number: '1' })
    expect(doc.sections[0].minutes.original).toBe(doc.sections[0].words / 200 + 1)
  })

  it('binds numbered list labels to distinct items instead of their section', async () => {
    const doc = await latex(String.raw`\section{Items}
\begin{enumerate}
\item\label{it:first} First item.
\item\label{it:second} Second item.
\end{enumerate}
\ref{it:first}, \autoref{it:second}`)
    expect(target(doc, 'it:first')).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'First item.' }] })
    expect(target(doc, 'it:second')).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'Second item.' }] })
    expect(doc.references['it:first'].blockId).not.toBe(doc.references['it:second'].blockId)
    expect(allInlines(doc).filter((item) => item.type === 'reference').map(({ text }) => text)).toEqual(['1', 'item 2'])
  })

  it('preserves explicit footnote marks without advancing the automatic counter or colliding targets', async () => {
    const doc = await latex(String.raw`\section{Notes}
A\footnote{First\label{fn:first}}
B\footnote[7]{Special\label{fn:special}}
C\footnote{Last\label{fn:last}}
D\footnote[7]{Again\label{fn:again}}
\ref{fn:first}, \ref{fn:special}, \ref{fn:last}, \ref{fn:again}`)
    expect(allBlocks(doc).filter((block) => block.type === 'footnote').map(({ number }) => number)).toEqual(['1', '7', '2', '7'])
    const references = allInlines(doc).filter((item) => item.type === 'reference')
    expect(references.map(({ text }) => text)).toEqual(['1', '7', '2', '7', '1', '7', '2', '7'])
    expect(doc.references['fn:special'].blockId).not.toBe(doc.references['fn:again'].blockId)
    expect(references[1].target).toEqual(doc.references['fn:special'])
    expect(references[3].target).toEqual(doc.references['fn:again'])
    expect(doc.warnings).toEqual([])
  })
})

describe('BUG2110 PDF Harden notes', () => {
  it('keeps a punctuated heading ahead of the equation heuristic', async () => {
    const doc = await pdf('1. Overview\n1.1 Graphs (A+B) (2024)\nx+y=0 (1)')
    expect(target(doc, '§1.1')).toMatchObject({ type: 'heading' })
    expect(doc.sections[0].children[0]).toMatchObject({ title: 'Graphs (A+B) (2024)', number: '1.1' })
    expect(doc.references['(2024)']).toBeUndefined()
    expect(target(doc, '(1)')).toMatchObject({ type: 'equation', text: 'x+y=0' })
  })

  it.each(['|x|', 'det A'])('indexes a numbered %s display', async (expression) => {
    const doc = await pdf(`1 Expressions\n${expression} (1)`)
    expect(target(doc, '(1)')).toMatchObject({ type: 'equation', text: expression, number: '1' })
    expect(doc.sections[0].minutes.original).toBe(doc.sections[0].words / 200 + 0.5)
  })

  it('keeps a forward prose reference from taking the display target', async () => {
    const doc = await pdf('1 Expressions\nFor x=0 see (1)\nx=0 (1)')
    expect(target(doc, '(1)')).toMatchObject({ type: 'equation', text: 'x=0' })
    expect(allBlocks(doc).filter((block) => block.type === 'equation')).toHaveLength(1)
    expect(allBlocks(doc)).toContainEqual(expect.objectContaining({ type: 'paragraph', content: [{ type: 'text', text: 'For x=0 see (1)' }] }))
  })

  it('recognizes an outline-free exclamation heading', async () => {
    const doc = await pdf('1 Introduction!\nAn ordinary paragraph.')
    expect(target(doc, '§1')).toMatchObject({ type: 'heading' })
    expect(doc.sections[0]).toMatchObject({ title: 'Introduction!', number: '1' })
  })

  it('matches bare appendix bookmarks to their printed numbers and preserves preceding prose', async () => {
    const doc = await pdf('1 Introduction\nBefore the appendix.\nA Auxiliary results\nAppendix prose.\nA.1 Examples\nExample prose.', [
      { title: 'Introduction', page: 1, level: 0 },
      { title: 'Auxiliary results', page: 1, level: 0 },
      { title: 'Examples', page: 1, level: 1 },
    ])
    expect(doc.sections.map(({ title, number }) => [title, number])).toEqual([['Introduction', '1'], ['Auxiliary results', 'A']])
    expect(doc.sections[0].blocks[1]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'Before the appendix.' }] })
    expect(target(doc, '§A')).toMatchObject({ type: 'heading' })
    expect(target(doc, '§A.1')).toMatchObject({ type: 'heading' })
    expect(doc.sections[1].children[0]).toMatchObject({ title: 'Examples', number: 'A.1' })
  })

  it.each(['A New Method', '1 A New Method'])('preserves the article in the bookmark title %s', async (printed) => {
    const doc = await pdf(`Preface.\n${printed}\nChapter prose.`, [{ title: 'A New Method', level: 0, page: 1 }])
    expect(doc.sections[0].blocks[0]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'Preface.' }] })
    expect(doc.sections[1]).toMatchObject({ title: 'A New Method', number: printed.startsWith('1 ') ? '1' : undefined })
    expect(doc.references['§A']).toBeUndefined()
  })
})

describe('BUG2110 EPUB Harden notes', () => {
  it('keeps a linked TOC parent across an auxiliary spine entry', async () => {
    const doc = await epub([
      { id: 'part', body: '<h1>Part I. Basics</h1><p><a href="aux.xhtml">Auxiliary page</a></p>' },
      { id: 'aux', auxiliary: true, body: '<h1>Auxiliary page</h1><p>Supporting text.</p>' },
      { id: 'intro', body: '<h1>Introduction</h1><p>Main text.</p>' },
    ], '<li><a href="part.xhtml">Part I. Basics</a><ol><li><a href="intro.xhtml">Introduction</a></li></ol></li>')
    const part = sections(doc.sections).find(({ title }) => title === 'Basics')!
    const auxiliary = sections(doc.sections).find(({ title }) => title === 'Auxiliary page')!
    expect(part.children.map(({ title }) => title)).toContain('Introduction')
    expect(auxiliary.children).toEqual([])
    expect(target(doc, 'intro.xhtml')).toMatchObject({ type: 'heading' })
    expect(doc.warnings).toEqual([])
  })

  it('keeps a pending filename-only heading through a nonbreaking-space paragraph', async () => {
    const doc = await epub([{ id: 'chapter', body: '<p>&#160;</p><h1 id="intro">1 Introduction</h1><p>Content.</p>' }],
      '<li><a href="chapter.xhtml">Introduction</a></li>')
    expect(sections(doc.sections)).toHaveLength(1)
    expect(doc.sections[0]).toMatchObject({ title: 'Introduction', number: '1' })
    expect(doc.references['chapter.xhtml']).toEqual(doc.references['chapter.xhtml#intro'])
    expect(doc.sections[0].words).toBe(3)
  })

  it('binds the wrapper around a figure image to the figure', async () => {
    const doc = await epub([{ id: 'chapter', body: '<h1>Figures</h1><figure><a id="fig-one"><img src="dot.png" alt="A dot"/></a><figcaption>Figure 1. A dot.</figcaption></figure><p><a href="#fig-one">See the figure.</a></p>' }], '')
    expect(target(doc, 'chapter.xhtml#fig-one')).toMatchObject({ type: 'figure', image: 'dot.png' })
    expect(doc.references['chapter.xhtml#fig-one']).toEqual(doc.references['Fig. 1'])
    expect(allInlines(doc)).toContainEqual(expect.objectContaining({ type: 'reference', key: 'chapter.xhtml#fig-one', target: doc.references['Fig. 1'] }))
    expect(doc.warnings).toEqual([])
  })

  it('excludes MathML annotations from heading titles while retaining presentation math', async () => {
    const doc = await epub([{ id: 'chapter', body: '<h1>An expression: <math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mi>x</mi><mo>+</mo><mi>y</mi></mrow><annotation encoding="application/x-tex">x+y</annotation><annotation-xml encoding="application/xhtml+xml"><span>hidden source</span></annotation-xml></semantics></math></h1>' }], '')
    expect(doc.sections[0].title).toBe('An expression: x+y')
    const math = allInlines(doc).find((item) => item.type === 'mathml')
    expect(math?.mathml).toContain('<mi>x</mi>')
    expect(math?.mathml).not.toMatch(/annotation|hidden source/)
    expect(math?.text).toBe('x+y')
  })
})

describe('BUG2110 Markdown Harden notes', () => {
  it('decodes entities once in prose while preserving literal code and escapes', async () => {
    const doc = await markdown('# Caf&#xE9;\n\n&copy; &NotEqualTilde; &#233; &#0; &#xD800; &#1114112; &unknown; &amp;eacute; &#38;eacute;\n\n`&eacute;` \\&eacute;\n\n[Contents](#café)\n\n```\n&eacute;\n```')
    const text = allInlines(doc).flatMap((item) => item.type === 'text' ? [item.text] : []).join('')
    expect(text).toContain('© ≂̸ é � � � &unknown; &eacute; &eacute;')
    expect(text).toContain('&eacute;')
    expect(allInlines(doc)).toContainEqual({ type: 'code', text: '&eacute;' })
    expect(allBlocks(doc)).toContainEqual(expect.objectContaining({ type: 'code', text: '&eacute;' }))
    expect(allInlines(doc)).toContainEqual(expect.objectContaining({ type: 'reference', key: '#café', target: doc.references['#café'] }))
  })

  it('decodes heading entities before creating Unicode fragment targets', async () => {
    const doc = await markdown('# Caf&eacute;\n[Contents](#café)')
    expect(doc.sections[0].title).toBe('Café')
    expect(target(doc, '#café')).toMatchObject({ type: 'heading' })
    expect(allInlines(doc)).toContainEqual(expect.objectContaining({ type: 'reference', target: doc.references['#café'] }))
    expect(doc.warnings).toEqual([])
  })

  it('keeps reference definitions out of visible prose and reading-time estimates', async () => {
    const doc = await markdown('## Chapter B\n[Chapter B][chapter-b]\n\n[chapter-b]: #chapter-b')
    expect(doc.sections[0].blocks.map(({ type }) => type)).toEqual(['heading', 'paragraph'])
    expect(doc.sections[0].words).toBe(4)
    expect(doc.sections[0].minutes.original).toBe(4 / 200)
    expect(allInlines(doc)).toContainEqual(expect.objectContaining({ type: 'reference', target: doc.references['#chapter-b'] }))
    expect(doc.warnings).toEqual([])
  })
})
