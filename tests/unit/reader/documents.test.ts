import { readFileSync } from 'node:fs'
import katex from 'katex'
import { describe, expect, it } from 'vitest'
import {
  CRASH_TIME_FACTOR,
  EXPLAINED_TIME_FACTOR,
  MAX_READER_BLOCKS,
  MAX_READER_SECTIONS,
  MAX_SOURCE_FILE_BYTES,
  parseReaderDocument,
  parseReaderPdf,
} from '../../../src/reader/doc'
import type { ReaderBlock, ReaderDocument, ReaderInline, ReaderSection } from '../../../src/reader/doc'

const fixture = (name: string) => readFileSync('tests/fixtures/reader/' + name)
const file = (name: string, data: BlobPart = new Uint8Array(fixture(name))) => new File([data], name)
const pdf = () => JSON.parse(fixture('pdf-text-outline.json').toString())

function* sections(document: ReaderDocument | ReaderSection[]): Generator<ReaderSection> {
  for (const section of Array.isArray(document) ? document : document.sections) {
    yield section
    yield* sections(section.children)
  }
}

function* blocks(contents: ReaderBlock[]): Generator<ReaderBlock> {
  for (const block of contents) {
    yield block
    if ('blocks' in block && block.blocks) yield* blocks(block.blocks)
    if (block.type === 'list') for (const item of block.items) yield* blocks(item)
  }
}

const allBlocks = (document: ReaderDocument) =>
  [...sections(document)].flatMap((section) => [...blocks(section.blocks)])

function allInlines(document: ReaderDocument): ReaderInline[] {
  function flatten(content: ReaderInline[]): ReaderInline[] {
    return content.flatMap((inline) =>
      'content' in inline && inline.content ? [inline, ...flatten(inline.content)] : [inline],
    )
  }
  return allBlocks(document).flatMap((block) =>
    'content' in block ? flatten(block.content) : block.type === 'figure' ? flatten(block.caption) : [],
  )
}

function assertTarget(document: ReaderDocument, key: string, type: ReaderBlock['type']) {
  const target = document.references[key]
  expect(target, key).toBeDefined()
  const section = [...sections(document)].find((section) => section.id === target.sectionId)
  expect(section, key).toBeDefined()
  const block = [...blocks(section!.blocks)].find((block) => block.id === target.blockId)
  expect(block?.type, key).toBe(type)
  return block!
}

describe('Reader documents', () => {
  it('builds a LaTeX tree with numbered theorems, displays, forward references, macros, and real content blocks', async () => {
    const doc = await parseReaderDocument(file('article.tex'))
    expect(doc.format).toBe('latex')
    expect(doc.title).toBe('A Small Book of Spaces')
    expect(doc.sections.map((section) => [section.kind, section.title])).toEqual([
      ['part', 'Spaces'],
      ['other', 'Bibliography'],
    ])
    const metric = doc.sections[0].children[0]
    expect(metric).toMatchObject({ kind: 'section', number: '1', label: 'sec:spaces' })
    expect(metric.children[0].children[0].title).toBe('Examples')
    expect(assertTarget(doc, 'thm:triangle', 'theorem')).toMatchObject({
      kind: 'theorem',
      number: '1.1',
      title: 'Triangle inequality',
      blocks: expect.arrayContaining([expect.objectContaining({ type: 'proof', title: 'Direct proof' })]),
    })
    expect(assertTarget(doc, 'lem:point', 'theorem')).toMatchObject({ kind: 'lemma', number: '1.2' })
    expect(assertTarget(doc, 'lem:new', 'theorem')).toMatchObject({ number: '2.1' })
    expect(assertTarget(doc, 'def:distance', 'theorem')).toMatchObject({ kind: 'definition', number: '1' })
    expect(allBlocks(doc).find((block) => block.type === 'theorem' && block.kind === 'remark')).toMatchObject({
      number: undefined,
    })
    expect(assertTarget(doc, 'eq:triangle', 'equation')).toMatchObject({
      tex: String.raw`\dist(x,z)\leq \dist(x,y)+\dist(y,z)`,
      number: '1',
      label: 'eq:triangle',
    })
    const align = assertTarget(doc, 'eq:last', 'equation')
    expect(align).toMatchObject({
      rows: [{ number: '2', label: 'eq:first' }, { number: undefined }, { number: '3', label: 'eq:last' }],
    })
    expect(doc.references['eq:last']).toMatchObject({ row: 2 })
    expect(doc.references['(3)']).toEqual(doc.references['eq:last'])
    const multline = assertTarget(doc, 'eq:multi', 'equation')
    expect(multline).toMatchObject({
      number: '4',
      rows: [{ number: undefined, label: 'eq:multi' }, { number: '4' }],
    })
    expect(doc.references['(4)']).toMatchObject({ blockId: multline.id, row: 1 })
    expect(allBlocks(doc).filter((block) => block.type === 'equation' && !block.number)).toHaveLength(3)
    expect(doc.macros).toEqual({
      '\\RR': '\\mathbf{R}',
      '\\norm': '\\lVert #1\\rVert',
      '\\dist': '\\operatorname{dist}',
      '\\argmin': '\\operatorname*{arg\\,min}',
      '\\zero': '0',
    })
    expect(assertTarget(doc, 'Fig. 1', 'figure')).toMatchObject({ image: 'figures/path.png' })
    expect(assertTarget(doc, 'tab:distances', 'table')).toMatchObject({
      rows: [
        [[{ type: 'text', text: 'Point' }], [{ type: 'text', text: 'Distance' }]],
        [[{ type: 'math', tex: 'x' }], [{ type: 'math', tex: '0' }]],
      ],
    })
    expect(doc.references['tab:caption']).toEqual(doc.references['tab:distances'])
    expect(assertTarget(doc, 'cite:sample', 'paragraph')).toBeDefined()
    for (const type of ['footnote', 'list', 'quote', 'code'])
      expect(allBlocks(doc).some((block) => block.type === type)).toBe(true)
    const inlines = allInlines(doc)
    expect(inlines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'reference',
          key: 'thm:triangle',
          text: 'Theorem 1.1',
          target: doc.references['thm:triangle'],
        }),
        expect.objectContaining({
          type: 'reference',
          key: 'eq:triangle',
          text: '(1)',
          target: doc.references['eq:triangle'],
        }),
        expect.objectContaining({
          type: 'reference',
          key: 'fig:path',
          text: 'Figure 1',
          target: doc.references['fig:path'],
        }),
        expect.objectContaining({
          type: 'reference',
          key: 'sec:spaces',
          text: '1',
          target: doc.references['sec:spaces'],
        }),
        expect.objectContaining({
          type: 'reference',
          key: 'tab:caption',
          text: 'Table 1',
          target: doc.references['tab:caption'],
        }),
        expect.objectContaining({ type: 'reference', key: 'sample', text: '[Sample]' }),
        expect.objectContaining({ type: 'reference', key: 'notes', text: '[1]' }),
        expect.objectContaining({ type: 'reference', key: 'eq:multi', text: '(4)' }),
        expect.objectContaining({ type: 'link', href: 'https://example.org/a%20b' }),
        expect.objectContaining({ type: 'emphasis' }),
        expect.objectContaining({ type: 'strong' }),
        { type: 'text', text: '\\unknowncommand{visible {nested} text}' },
      ]),
    )
    expect(doc.warnings).toEqual(['Unknown LaTeX command \\unknowncommand.'])
  })

  it('resolves references inside TeX and preserves optional macro arguments and unknown math commands', async () => {
    const source = String.raw`
\documentclass{article}
\newcommand{\field}[1][R]{\mathbb{#1}}
\begin{document}
\section{A section}\label{sec:a}
Text $\field,\field[C],\unknownmath{x}$.
\begin{equation*} z=\ref{sec:a}+\eqref{eq:later}\end{equation*}
\begin{equation}\label{eq:later}z=2\end{equation}
\end{document}`
    const doc = await parseReaderDocument(file('math.tex', source))
    expect(doc.macros['\\field']).toBe('\\mathbb{#1}')
    expect(allInlines(doc)).toContainEqual({ type: 'math', tex: '\\field{R},\\field{C},\\unknownmath{x}' })
    expect(allBlocks(doc)).toContainEqual(
      expect.objectContaining({ type: 'equation', tex: 'z=\\text{1}+\\text{(1)}' }),
    )
    expect(doc.warnings).toEqual(['Unknown LaTeX command \\unknownmath.'])
  })

  it.each([
    { cls: 'book', part: 'I', equation: '1.1', sectionNumber: undefined },
    { cls: 'amsbook', part: '1', equation: '2', sectionNumber: '1.1.1' },
  ])('uses $cls numbering for the preface and section depth', async ({ cls, part, equation, sectionNumber }) => {
    const source = String.raw`\documentclass{${cls}}
\begin{document}
\part{Foundations}
\chapter*{Preface}
\begin{equation}\label{eq:preface}x=1\end{equation}
\chapter{First chapter}
\begin{equation}\label{eq:chapter}y=2\end{equation}
\section{Results}\subsection{Details}\subsubsection{Examples}\label{sec:example}
See \eqref{eq:preface}, \eqref{eq:chapter} and \ref{sec:example}.
\end{document}`
    const doc = await parseReaderDocument(file('book.tex', source))
    expect(doc.sections[0]).toMatchObject({ kind: 'part', number: part })
    expect(assertTarget(doc, '(1)', 'equation')).toMatchObject({ label: 'eq:preface' })
    expect(assertTarget(doc, `(${equation})`, 'equation')).toMatchObject({ label: 'eq:chapter' })
    expect([...sections(doc)].at(-1)).toMatchObject({ title: 'Examples', number: sectionNumber })
    const refs = allInlines(doc).filter((item) => item.type === 'reference')
    expect(refs.map((item) => item.text)).toEqual(['(1)', `(${equation})`, '1.1.1'])
  })

  it('keeps an empty line after an end-of-line LaTeX comment', async () => {
    const doc = await parseReaderDocument(file('comments.tex', 'One% end\n\nTwo% join\nfold.'))
    expect(allInlines(doc)).toEqual([{ type: 'text', text: 'One' }, { type: 'text', text: 'Twofold.' }])
  })

  it('resets and prefixes theorem counters subordinate to another theorem', async () => {
    const source = String.raw`
\documentclass{article}
\usepackage{amsthm}
\newtheorem{thm}{Theorem}[section]
\newtheorem{claim}{Claim}[thm]
\begin{document}
\section{Results}
\begin{thm}First theorem.\end{thm}
\begin{claim}\label{cl:first}First claim.\end{claim}
\begin{claim}\label{cl:second}Second claim.\end{claim}
\begin{thm}Second theorem.\end{thm}
\begin{claim}\label{cl:third}Third claim.\end{claim}
See \ref{cl:first}, \ref{cl:second}, and \ref{cl:third}.
\end{document}`
    const doc = await parseReaderDocument(file('nested-counters.tex', source))
    for (const [label, number] of [['cl:first', '1.1.1'], ['cl:second', '1.1.2'], ['cl:third', '1.2.1']]) {
      expect(assertTarget(doc, label, 'theorem')).toMatchObject({ number })
      expect(allInlines(doc)).toContainEqual(expect.objectContaining({ key: label, text: number }))
    }
    expect(doc.warnings).toEqual([])
  })

  it('numbers tables at captions and points their labels to the captioned rows', async () => {
    const doc = await parseReaderDocument(
      file(
        'table-captions.tex',
        String.raw`
\documentclass{article}
\begin{document}
\begin{tabular}{l}Layout\end{tabular}
\begin{table}
\caption*{Unnumbered caption}
\begin{tabular}{l}Unnumbered\end{tabular}
\end{table}
\begin{table}
\verb|\caption{literal text}|
\begin{verbatim}
\caption{literal block}
\end{verbatim}
\caption[Short]{First caption\label{tab:inside}}\label{tab:first}
\begin{tabular}{l}First\end{tabular}
\caption{Second caption}\label{tab:second}
\begin{tabular}{l}Second\end{tabular}
\end{table}
\begin{table}
\begin{tabular}{l}Third\end{tabular}
\caption{Third caption}\label{tab:third}
\end{table}
See \autoref{tab:first}, \autoref{tab:second}, and \autoref{tab:third}.
\end{document}`,
      ),
    )
    const first = assertTarget(doc, 'Table 1', 'table')
    expect(first).toMatchObject({ rows: [[[{ type: 'text', text: 'First' }]]] })
    expect(doc.references['tab:inside']).toEqual(doc.references['Table 1'])
    expect(doc.references['tab:first']).toEqual(doc.references['Table 1'])
    expect(assertTarget(doc, 'Table 2', 'table')).toMatchObject({
      rows: [[[{ type: 'text', text: 'Second' }]]],
    })
    expect(doc.references['tab:second']).toEqual(doc.references['Table 2'])
    expect(assertTarget(doc, 'Table 3', 'table')).toMatchObject({
      rows: [[[{ type: 'text', text: 'Third' }]]],
    })
    expect(doc.references['tab:third']).toEqual(doc.references['Table 3'])
    expect(doc.references['Table 4']).toBeUndefined()
    const refs = allInlines(doc).filter((item) => item.type === 'reference')
    expect(refs.map((item) => item.text)).toEqual(['Table 1', 'Table 2', 'Table 3'])
    expect(allInlines(doc)).toContainEqual({ type: 'code', text: '\\caption{literal text}' })
    expect(allBlocks(doc)).toContainEqual(
      expect.objectContaining({ type: 'code', text: '\\caption{literal block}' }),
    )
    expect(doc.warnings).toEqual([])
  })

  it('retains literal row contents and references in a captioned LaTeX table', async () => {
    const source = String.raw`
\documentclass{article}
\begin{document}
\begin{table}
\caption{State transitions}\label{tab:states}
\begin{tabular}{ll}
\hline
\verb|x&y| & description \\
\verb|\end{table}| & explanation \\
\verb|\hline| & horizontal rule \\
\hline
\end{tabular}
\end{table}
The entries in \autoref{tab:states} are examples.
\end{document}`
    const doc = await parseReaderDocument(file('table-literal.tex', source))
    expect(assertTarget(doc, 'tab:states', 'table')).toMatchObject({
      rows: [
        [[{ type: 'code', text: 'x&y' }], [{ type: 'text', text: 'description' }]],
        [[{ type: 'code', text: '\\end{table}' }], [{ type: 'text', text: 'explanation' }]],
        [[{ type: 'code', text: '\\hline' }], [{ type: 'text', text: 'horizontal rule' }]],
      ],
    })
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({ key: 'tab:states', text: 'Table 1', target: doc.references['tab:states'] }),
    )
    expect(doc.warnings).toEqual([])
  })

  it('keeps bracketed quotation, code and cell text and consumes tabular width and position', async () => {
    const source = String.raw`
\documentclass{article}
\usepackage{tabularx}
\begin{document}
\begin{quote}[Smith 2024] A quotation.\end{quote}
\begin{verbatim}
[1, 2, 3]
\end{verbatim}
\begin{tabular}{l}[Optional]\\\end{tabular}
\begin{tabular*}{\linewidth}[t]{l}[First]\\\end{tabular*}
\begin{tabularx}{\linewidth}[t]{X}[Second]\\\end{tabularx}
\end{document}`
    const doc = await parseReaderDocument(file('brackets.tex', source))
    const blocks = allBlocks(doc)
    expect(blocks).toContainEqual(expect.objectContaining({ type: 'code', text: '[1, 2, 3]' }))
    expect(blocks).toContainEqual(
      expect.objectContaining({ type: 'paragraph', content: [{ type: 'text', text: '[Smith 2024] A quotation.' }] }),
    )
    expect(blocks.filter((block) => block.type === 'table').map((block) => block.rows)).toEqual(
      ['[Optional]', '[First]', '[Second]'].map((text) => [[[{ type: 'text', text }]]]),
    )
    expect(doc.warnings).toEqual([])
  })

  it('preserves wrapped inline TeX, caption labels, and unknown figure content', async () => {
    const source = String.raw`
\documentclass{article}
\begin{document}
A number $a +
b$ from another \(c
 + d\). See \autoref{fig:inside}.
\begin{figure}
\centering
\unknowndiagram{Preserved diagram}
\caption{A diagram\label{fig:inside}}
\end{figure}
\end{document}`
    const doc = await parseReaderDocument(file('float.tex', source))
    expect(allInlines(doc)).toContainEqual({ type: 'math', tex: 'a +\nb' })
    expect(allInlines(doc)).toContainEqual({ type: 'math', tex: 'c\n + d' })
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({ type: 'reference', key: 'fig:inside', text: 'Figure 1' }),
    )
    expect(assertTarget(doc, 'fig:inside', 'figure')).toMatchObject({
      number: '1',
      caption: [{ type: 'text', text: 'A diagram' }],
      body: [{ type: 'text', text: '\\unknowndiagram{Preserved diagram}' }],
    })
    expect(doc.warnings).toEqual(['Unknown LaTeX command \\unknowndiagram.'])
  })

  it('materializes section, proof, and theorem titles after resolving forward references', async () => {
    const doc = await parseReaderDocument(
      file(
        'titles.tex',
        String.raw`
\documentclass{article}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}{Lemma}
\begin{document}
\section{Around \autoref{thm:a}}
\begin{proof}[Proof of \autoref{thm:a}] First prove it. \end{proof}
\begin{lemma}[Supports \autoref{thm:a}] A technical fact. \end{lemma}
\begin{theorem}\label{thm:a} A result. \end{theorem}
\end{document}`,
      ),
    )
    expect(doc.sections[0].title).toBe('Around Theorem 1')
    expect(allBlocks(doc)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'proof', title: 'Proof of Theorem 1' }),
        expect.objectContaining({ type: 'theorem', title: 'Supports Theorem 1' }),
      ]),
    )
    expect(doc.warnings).toEqual([])
  })

  it('selects the LaTeX main file and expands relative ZIP includes up to a missing file', async () => {
    const doc = await parseReaderDocument(file('two-files.zip'))
    expect(doc.sections[0], doc.warnings.join(' ')).toMatchObject({
      title: 'Archive',
      children: [{ title: 'Sets', label: 'sec:sets' }],
    })
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({
        type: 'reference',
        key: 'sec:sets',
        text: '1.1',
        target: doc.references['sec:sets'],
      }),
    )
    expect(doc.warnings).toEqual(['Missing or invalid LaTeX include: missing'])
  })

  it('expands archive includes before splitting equation and align environments', async () => {
    const doc = await parseReaderDocument(file('environment-input.zip'))
    expect(assertTarget(doc, 'eq:sample', 'equation')).toMatchObject({ tex: 'x=1', number: '1' })
    expect(allBlocks(doc).filter((block) => block.type === 'equation')).toEqual([
      expect.objectContaining({ tex: 'x=1', label: 'eq:sample' }),
      expect.objectContaining({
        tex: expect.stringMatching(/\\begin\{aligned\}[\s\S]*x=1[\s\S]*y&=2[\s\S]*\\end\{aligned\}/),
      }),
    ])
    expect(allInlines(doc)).toContainEqual(expect.objectContaining({ key: 'eq:sample', text: '(1)' }))
    expect(
      allBlocks(doc).filter(
        (block) =>
          block.type === 'paragraph' &&
          block.content.some((item) => item.type === 'text' && item.text === 'Before x=1 after.'),
      ),
    ).toHaveLength(2)
    expect(doc.warnings).toEqual([])
  })

  it('passes a plain macro map to KaTeX and consumes unused arguments', async () => {
    const source = String.raw`
\documentclass{article}
\newcommand{\firstofpair}[2]{#1}
\newcommand{\third}[3]{#3}
\newcommand{\oneword}[1]{q}
\newcommand{\choosefirst}[2]{\frac{#1}}
\begin{document}
$\firstofpair{x}{y}+\third{a}{b}{z}+\oneword{t}$
\end{document}`
    const doc = await parseReaderDocument(file('arity.tex', source))
    const math = allInlines(doc).find((item) => item.type === 'math')
    if (!math) throw new Error('Expected a math expression')
    expect(Object.getPrototypeOf(doc.macros)).toBe(Object.prototype)
    for (const macros of [doc.macros, structuredClone(doc.macros)]) {
      const rendered = katex.renderToString(math.tex, { macros, output: 'html' })
      const node = new DOMParser().parseFromString(rendered, 'text/html')
      expect(node.body.textContent).toBe('x+z+q')
      const renderedFraction = katex.renderToString('\\choosefirst{a}{b}{c}', { macros, output: 'mathml' })
      const fraction = new DOMParser().parseFromString(renderedFraction, 'text/html').querySelector('mfrac')
      expect(Array.from(fraction!.children, (child) => child.textContent)).toEqual(['a', 'c'])
    }
    expect(doc.warnings).toEqual([])
  })

  it('renders each formula with the macro bindings in effect at its use', async () => {
    const doc = await parseReaderDocument(
      file(
        'redefinitions.tex',
        String.raw`
\documentclass{article}
\newcommand{\quantity}{x}
\newcommand{\indirect}{\quantity}
\newcommand{\chosen}[1][\indirect]{#1}
\begin{document}
$\quantity$ $\indirect$ $\chosen$
\begin{equation}\indirect\end{equation}
\renewcommand{\quantity}{y}
$\quantity$ $\indirect$ $\chosen$
\begin{equation}\indirect\end{equation}
\begin{quote}
\renewcommand{\quantity}{z}
$\quantity$ $\indirect$ $\chosen[7]$
\end{quote}
$\quantity$ $\indirect$ $\chosen$
\end{document}`,
      ),
    )
    const visible = (tex: string) =>
      new DOMParser().parseFromString(
        katex.renderToString(tex, { macros: doc.macros, output: 'html' }),
        'text/html',
      ).body.textContent
    const inlines = allInlines(doc).flatMap((item) => (item.type === 'math' ? [visible(item.tex)] : []))
    const displays = allBlocks(doc).flatMap((item) =>
      item.type === 'equation' && item.tex ? [visible(item.tex)] : [],
    )
    expect(inlines).toEqual(['x', 'x', 'x', 'y', 'y', 'y', 'z', 'z', '7', 'y', 'y', 'y'])
    expect(displays).toEqual(['x', 'y'])
    expect(doc.macros['\\quantity']).toBe('y')
    expect(doc.warnings).toEqual([])
  })

  it('restores a built-in between its local and global redefinitions', async () => {
    const doc = await parseReaderDocument(
      file(
        'builtin.tex',
        String.raw`
\documentclass{article}
\newcommand{\radical}{\sqrt{x}}
\begin{document}
\begin{quote}
\renewcommand{\sqrt}[1]{#1+1}
$\sqrt{x}$
\end{quote}
$\radical$
\renewcommand{\sqrt}[1]{#1+2}
$\sqrt{x}$
\newcommand{\late}{z}
\end{document}`,
      ),
    )
    const markup = allInlines(doc)
      .filter((item) => item.type === 'math')
      .map((item) =>
        katex.renderToString(item.tex, {
          macros: doc.macros,
          output: 'mathml',
        }),
      )
    expect(markup[0]).toContain('<mi>x</mi><mo>+</mo><mn>1</mn>')
    expect(markup[1]).toContain('<msqrt>')
    expect(markup[2]).toContain('<mi>x</mi><mo>+</mo><mn>2</mn>')
    expect(doc.macros['\\late']).toBe('z')
    expect(doc.warnings).toEqual([])
  })

  it('applies local macro declarations in figure source order', async () => {
    const doc = await parseReaderDocument(
      file(
        'figure-bindings.tex',
        String.raw`
\documentclass{article}
\newcommand{\quantity}{x}
\begin{document}
Before $\quantity$.
\begin{figure}
$\quantity$
\renewcommand{\quantity}{y}
\includegraphics{diagram.png}
\caption{Figure $\quantity$}\label{fig:local}
$\quantity$
\end{figure}
After $\quantity$.
\end{document}`,
      ),
    )
    const values = (inlines: ReaderInline[]) =>
      inlines.flatMap((item) => {
        if (item.type !== 'math') return []
        const html = katex.renderToString(item.tex, { macros: doc.macros, output: 'html' })
        return [new DOMParser().parseFromString(html, 'text/html').body.textContent]
      })
    const figure = assertTarget(doc, 'fig:local', 'figure')
    if (figure.type !== 'figure') throw new Error('Expected a figure')
    expect(figure.image).toBe('diagram.png')
    expect(values(figure.caption)).toEqual(['y'])
    expect(values(figure.body ?? [])).toEqual(['x', 'y'])
    expect(values(allBlocks(doc).flatMap((block) => (block.type === 'paragraph' ? block.content : [])))).toEqual([
      'x', 'x',
    ])
    expect(doc.warnings).toEqual([])
  })

  it('binds math inside brace groups, formatting arguments, and deferred footnotes', async () => {
    const doc = await parseReaderDocument(
      file(
        'brace-bindings.tex',
        String.raw`
\documentclass{article}
\newcommand{\quantity}{x}
\begin{document}
$\quantity$
{\renewcommand{\quantity}{y}$\quantity$ \emph{\renewcommand{\quantity}{z}$\quantity$}
$\quantity$\footnote{$\quantity$}}
$\quantity$
\renewcommand{\quantity}{w}
$\quantity$
\end{document}`,
      ),
    )
    const math = allInlines(doc)
      .filter((item) => item.type === 'math')
      .map((item) =>
        katex.renderToString(item.tex, {
          macros: doc.macros,
          output: 'mathml',
        }),
      )
    expect(math.map((markup) => /<mi>([a-z])<\/mi>/.exec(markup)?.[1])).toEqual([
      'x',
      'y',
      'z',
      'y',
      'x',
      'w',
      'y',
    ])
    expect(doc.warnings).toEqual([])
  })

  it('consumes starred alignment breaks and preserves the row spacing', async () => {
    const doc = await parseReaderDocument(
      file(
        'starred-break.tex',
        String.raw`
\begin{align}
x&=1 \label{eq:one}\\*[3pt] y&=2 \label{eq:two}\\ *z&=3
\end{align}`,
      ),
    )
    const equation = assertTarget(doc, 'eq:two', 'equation')
    expect(equation).toMatchObject({
      tex: expect.stringContaining('\\\\[3pt]'),
      rows: [{ number: '1' }, { number: '2' }, { number: '3' }],
    })
    if (equation.type !== 'equation' || !equation.tex) throw new Error('Missing equation TeX')
    const markup = katex.renderToString(equation.tex, { macros: doc.macros, output: 'mathml' })
    expect(markup).toContain('rowspacing=')
    expect(markup.match(/>∗</g)).toHaveLength(1)
    expect(markup).not.toMatch(/<mi>p<|<mi>t</)
    expect(doc.references['eq:two'].row).toBe(1)
  })

  it('expands gzip and ustar, resolves a .bbl and image, and warns on recursive includes', async () => {
    const doc = await parseReaderDocument(file('book.tar.gz'))
    expect(doc.sections[0], doc.warnings.join(' ')).toMatchObject({
      title: 'Collected papers',
      children: [{ title: 'Partial results' }],
    })
    expect(assertTarget(doc, 'fig:dot', 'figure')).toMatchObject({
      image: 'book/figures/dot.png',
      images: ['book/figures/dot.png', 'book/chapters/local.png'],
    })
    expect(assertTarget(doc, 'principle:end', 'theorem')).toMatchObject({
      kind: 'theorem',
      name: 'Principle',
      number: '1',
    })
    expect(doc.assets['book/figures/dot.png']).toMatchObject({ mediaType: 'image/png' })
    expect(doc.assets['book/figures/dot.png'].bytes.slice(0, 4)).toEqual(new Uint8Array([137, 80, 78, 71]))
    expect(assertTarget(doc, 'cite:outer', 'paragraph')).toBeDefined()
    expect(assertTarget(doc, 'footnote:1', 'footnote')).toMatchObject({
      blocks: [
        expect.objectContaining({
          type: 'figure',
          image: 'book/chapters/local.png',
        }),
      ],
    })
    expect(doc.assets['book/chapters/local.png']).toMatchObject({
      mediaType: 'image/png',
    })
    expect(doc.warnings).toEqual(['Cyclic LaTeX include: book/paper.tex'])
  })

  it('resolves EPUB nav and chapter links to heading, body, and inline IDs removed by DOMPurify', async () => {
    const doc = await parseReaderDocument(file('nav-anchors.epub'))
    const chapters = [
      ['heading', 'title', 'Nav heading', 'Source heading'],
      ['body', 'head', 'Nav body', 'Source body'],
      ['inline', 'body', 'Nav inline', 'Source inline'],
    ]
    expect(doc.sections).toHaveLength(chapters.length)
    for (const [i, [path, id, title, content]] of chapters.entries()) {
      const key = 'OPS/' + path + '.xhtml#' + id
      const section = doc.sections[i]
      expect(section).toMatchObject({ kind: 'chapter', title, label: id })
      expect(assertTarget(doc, key, 'heading')).toMatchObject({
        id: section.blocks[0].id,
        content: [{ type: 'text', text: content }],
      })
      expect(allInlines(doc)).toContainEqual(
        expect.objectContaining({ type: 'reference', key, target: doc.references[key] }),
      )
    }
    expect(doc.warnings).toEqual([])
  })

  it('preserves a spine navigation document and numbers headings with unnumbered nav labels', async () => {
    const doc = await parseReaderDocument(file('spine-navigation.epub'))
    const [contents, chapter] = doc.sections
    expect(contents.title).toBe('Table of contents')
    expect(contents.blocks.map((block) => block.type)).toEqual(['heading', 'list'])
    expect(chapter).toMatchObject({ title: 'Introduction', number: '1' })
    const heading = assertTarget(doc, '§1', 'heading')
    expect(heading).toBe(chapter.blocks[0])
    const key = 'OPS/chapter.xhtml#intro'
    expect(doc.references[key]).toEqual(doc.references['§1'])
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({ type: 'reference', key, target: doc.references[key] }),
    )
    expect(doc.warnings).toEqual([])
  })

  it('follows EPUB spine and nav, keeps MathML and links, and sanitizes XHTML', async () => {
    const doc = await parseReaderDocument(file('book.epub'))
    expect(doc.title, doc.warnings.join(' ')).toBe('Mathematics from EPUB')
    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0]).toMatchObject({ kind: 'part', title: 'Algebra', number: 'I' })
    const [chapter, last] = doc.sections[0].children
    expect(chapter).toMatchObject({ kind: 'chapter', title: 'First chapter', label: 'start' })
    expect(assertTarget(doc, 'EPUB/text/first.xhtml#start', 'heading').id).toBe(chapter.blocks[0].id)
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({
        type: 'reference',
        key: 'EPUB/text/first.xhtml#start',
        target: doc.references['EPUB/text/first.xhtml#start'],
      }),
    )
    expect(last).toMatchObject({ kind: 'chapter', title: 'Last chapter', label: 'finish' })
    expect(assertTarget(doc, 'EPUB/text/second.xhtml#finish', 'heading')).toMatchObject({
      id: last.blocks[0].id,
      content: [{ type: 'text', text: 'Final work' }],
    })
    expect(last.blocks.find((block) => block.type === 'list')?.items).toMatchObject(
      ['Median', 'Middle value.'].map((text) => [{ type: 'paragraph', content: [{ type: 'text', text }] }]),
    )
    expect(last.blocks).toContainEqual(expect.objectContaining({ type: 'code', text: 'first line\nsecond line' }))
    expect(chapter.children[0].title).toBe('A smaller section')
    expect(chapter.children[0].children[0]).toMatchObject({
      title: 'A small detail',
      blocks: expect.arrayContaining([
        expect.objectContaining({
          type: 'paragraph',
          content: [{ type: 'text', text: 'Text inside a navigation anchor.' }],
        }),
      ]),
    })
    const child = assertTarget(doc, 'EPUB/text/first.xhtml#small', 'heading')
    expect(child.id).toBe(chapter.children[0].blocks[0].id)
    const heading = assertTarget(doc, 'EPUB/text/first.xhtml#whole', 'heading')
    expect(heading.id).toBe(chapter.blocks[0].id)
    expect(heading).toMatchObject({
      content: expect.arrayContaining([
        expect.objectContaining({ type: 'mathml', mathml: expect.stringContaining('<mi>V</mi>') }),
        { type: 'text', text: ' and its applications' },
      ]),
    })
    expect(doc.sections[0].children).toHaveLength(2)
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({ type: 'mathml', mathml: expect.stringContaining('<mi>x</mi>') }),
    )
    const display = assertTarget(doc, 'EPUB/text/first.xhtml#wrap', 'equation')
    expect(display).toMatchObject({ type: 'equation', mathml: expect.stringContaining('<mn>2</mn>') })
    const at = chapter.blocks.findIndex((block) => block.id === display.id)
    expect(chapter.blocks[at - 1]).toMatchObject({
      type: 'paragraph',
      content: [{ type: 'text', text: 'Before ' }],
    })
    expect(chapter.blocks[at + 1]).toMatchObject({
      type: 'paragraph',
      content: [{ type: 'text', text: ' after.' }],
    })
    expect(chapter.minutes.original).toBe(chapter.words / 200 + 0.5)
    const smallSection = chapter.children[0]
    expect(smallSection.minutes.original).toBe(smallSection.words / 200 + 1)
    const table = smallSection.blocks.find((block) => block.type === 'table')
    expect(table?.caption).toEqual([
      { type: 'text', text: 'Measurements at ' },
      { type: 'emphasis', content: [{ type: 'text', text: 'noon' }] },
    ])
    expect(table?.rows[1][0]).toContainEqual(
      expect.objectContaining({
        type: 'mathml',
        display: true,
        mathml: expect.stringContaining('<mi>w</mi>'),
      }),
    )
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({
        type: 'reference',
        key: 'EPUB/text/second.xhtml#finish',
        text: 'the end',
        target: doc.references['EPUB/text/second.xhtml#finish'],
      }),
    )
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({
        type: 'reference',
        key: 'EPUB/text/first.xhtml#begin',
        text: 'a',
        target: doc.references['EPUB/text/first.xhtml#begin'],
        content: [expect.objectContaining({ type: 'mathml', mathml: expect.stringContaining('<mi>a</mi>') })],
      }),
    )
    expect(assertTarget(doc, 'EPUB/text/first.xhtml#fn', 'footnote')).toBeDefined()
    const listNote = assertTarget(doc, 'EPUB/text/first.xhtml#list-fn', 'footnote')
    expect(listNote).toMatchObject({
      blocks: [
        expect.objectContaining({ type: 'paragraph', content: [{ type: 'text', text: 'Another footnote.' }] }),
      ],
    })
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({
        type: 'reference',
        key: 'EPUB/text/first.xhtml#list-fn',
        target: doc.references['EPUB/text/first.xhtml#list-fn'],
      }),
    )
    expect(assertTarget(doc, 'EPUB/text/first.xhtml#formula-figure', 'figure')).toMatchObject({
      caption: [{ type: 'text', text: 'A formula diagram.' }],
      blocks: [
        expect.objectContaining({
          type: 'equation',
          mathml: expect.stringContaining('<mi>z</mi>'),
        }),
      ],
    })
    expect(assertTarget(doc, 'Fig. 1.1', 'figure')).toMatchObject({
      image: 'EPUB/images/dot.png',
      alt: 'Dot',
    })
    expect(assertTarget(doc, 'EPUB/text/first.xhtml#wrapped-img', 'figure')).toMatchObject({
      image: 'EPUB/images/wrapped.png',
      alt: 'A wrapped diagram',
    })
    expect(assertTarget(doc, 'EPUB/text/first.xhtml#named-cell', 'table')).toBe(table)
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({
        type: 'reference',
        key: 'EPUB/text/first.xhtml#named-cell',
        target: doc.references['EPUB/text/first.xhtml#named-cell'],
      }),
    )
    const json = JSON.stringify(doc)
    expect(json).not.toMatch(/UNWANTED|javascript:|onload/)
    expect(json).toContain('Unsafe address')
    expect(Object.keys(doc.assets)).toEqual(['EPUB/images/wrapped.png', 'EPUB/images/dot.png'])
    expect(doc.warnings).toEqual([])
  })

  it('parses Markdown headings, figures, notes, tables and math outside code fences', async () => {
    const doc = await parseReaderDocument(file('book.md'))
    expect(doc.sections[0]).toMatchObject({
      title: 'Foundations',
      number: '1',
      children: [{ title: 'Notes', number: '1.1' }],
    })
    expect(allBlocks(doc)).toContainEqual(
      expect.objectContaining({ type: 'equation', tex: '\\int_0^1 x\\,dx = \\frac{1}{2}' }),
    )
    expect(allInlines(doc)).toContainEqual({ type: 'math', tex: 'e^{i\\pi}+1=0' })
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({
        type: 'reference',
        key: '#11-notes',
        target: doc.references['§1.1'],
      }),
    )
    expect(allBlocks(doc)).toContainEqual(
      expect.objectContaining({ type: 'code', language: 'text', text: '# Not a heading\n$$not math$$' }),
    )
    expect(allBlocks(doc).map((block) => block.type)).toEqual(
      expect.arrayContaining(['heading', 'paragraph', 'equation', 'quote', 'list', 'table', 'figure', 'footnote']),
    )
    expect(doc.warnings).toEqual([])
  })

  it('keeps TeX in formatted Markdown and counts the display in reading time', async () => {
    const source = '# Math\n\n**Before $$x=1$$ after.**\n\n*Number $x^*$ and $x_1$*'
    const doc = await parseReaderDocument(file('wrapped.md', source))
    const [section] = doc.sections
    expect(section.blocks.map((block) => block.type)).toEqual([
      'heading', 'paragraph', 'equation', 'paragraph', 'paragraph',
    ])
    expect(section.blocks[2]).toMatchObject({ tex: 'x=1' })
    expect(section.words).toBe(5)
    expect(section.minutes.original).toBe(5 / 200 + 0.5)
    expect(section.blocks[4]).toMatchObject({ content: [{ type: 'emphasis' }] })
    expect(allInlines(doc).filter((item) => item.type === 'math').map((item) => item.tex)).toEqual(['x^*', 'x_1'])
  })

  it('resolves a literal Unicode Markdown fragment to its heading', async () => {
    const doc = await parseReaderDocument(file('french.md', '# Éléments\n\n[Voir la section](#éléments)'))
    expect(allInlines(doc)).toContainEqual(
      expect.objectContaining({ key: '#éléments', target: doc.references['éléments'] }),
    )
    expect(doc.warnings).toEqual([])
  })

  it.each(['numbered', 'unnumbered'])('matches %s PDF bookmarks to printed headings', async (bookmarkStyle) => {
    const extracted = pdf()
    if (bookmarkStyle === 'unnumbered') {
      for (const item of extracted.outline) item.title = item.title.replace(/^(?:Chapter )?\d+(?:\.\d+)* /, '')
      extracted.pages[0].body = extracted.pages[0].body.replace('Chapter 1 ', 'Chapter 1\n')
    }
    const doc = await parseReaderPdf(extracted)
    expect(doc.sections.map((section) => [section.title, section.pageFrom, section.pageTo])).toEqual([
      ['Foundations', 1, 2],
      ['Limits', 3, 3],
    ])
    expect(doc.sections[0].children.map((section) => [section.title, section.pageFrom, section.pageTo])).toEqual([
      ['Compactness', 1, 2],
      ['Sequences', 2, 2],
    ])
    expect(doc.sections[0].blocks[1]).toMatchObject({ content: [{ type: 'text', text: 'Ideas about sets.' }] })
    expect(assertTarget(doc, '§1.1', 'heading')).toMatchObject({ page: 1 })
    expect(assertTarget(doc, 'Theorem 1.1', 'theorem')).toMatchObject({ title: 'Finite subcover', number: '1.1' })
    expect(assertTarget(doc, 'Definition 1.4', 'theorem')).toMatchObject({ kind: 'definition', page: 2 })
    expect(assertTarget(doc, 'Lemma 1.5', 'theorem')).toMatchObject({ kind: 'lemma' })
    expect(assertTarget(doc, '(1.2)', 'equation')).toMatchObject({ text: 'x + y = z', number: '1.2' })
    expect(assertTarget(doc, 'Fig. 1.3', 'figure')).toMatchObject({
      caption: [{ type: 'text', text: 'A cover of the unit interval.' }],
    })
  })

  it('finds numbered PDF sections without an outline', async () => {
    const doc = await parseReaderPdf({ ...pdf(), outline: [] })
    expect(doc.sections[0]).toMatchObject({
      kind: 'chapter',
      title: 'Foundations',
      children: [{ kind: 'section', title: 'Compactness' }, { title: 'Sequences' }],
    })
    expect(doc.sections[1]).toMatchObject({ title: 'Limits', pageFrom: 3, pageTo: 3 })
  })

  it('keeps paragraphs in their sections when a PDF bookmark title wraps', async () => {
    const titles = ['Introduction', 'An introduction to foundational methods for comparing structures', 'Conclusion']
    const doc = await parseReaderPdf({
      pageCount: 1,
      hasText: true,
      pages: [{
        page: 1,
        label: '1',
        body: [
          '1 Introduction',
          'First paragraph.',
          '2 An introduction to foundational methods for',
          'comparing structures',
          'Second paragraph.',
          '3 Conclusion',
          'Final paragraph.',
        ].join('\n'),
      }],
      outline: titles.map((title) => ({ title, page: 1, level: 0 })),
    })
    expect(doc.sections.map((section) => section.title)).toEqual(titles)
    expect(doc.sections.map((section) => section.blocks[1])).toMatchObject(
      ['First paragraph.', 'Second paragraph.', 'Final paragraph.'].map((text) => ({
        content: [{ type: 'text', text }],
      })),
    )
    expect(assertTarget(doc, '§2', 'heading')).toBe(doc.sections[1].blocks[0])
  })

  it('recognizes ordinary PDF headings, functions and declarations alongside prose references', async () => {
    const doc = await parseReaderPdf({
      pageCount: 1,
      hasText: true,
      outline: [],
      pages: [{
        page: 1,
        label: '1',
        body: [
          '1 Why compactness?',
          'sin x (1)',
          'log x (2)',
          'Theorem 1 gives a finite subcover.',
          'Theorem 1 Every cover has a finite subcover.',
          '',
          'Figure 1 shows a finite subcover.',
          'Figure 1: A finite subcover.',
        ].join('\n'),
      }],
    })
    expect(doc.sections[0].title).toBe('Why compactness?')
    expect(assertTarget(doc, '§1', 'heading')).toBe(doc.sections[0].blocks[0])
    expect(assertTarget(doc, '(1)', 'equation')).toMatchObject({ text: 'sin x' })
    expect(assertTarget(doc, '(2)', 'equation')).toMatchObject({ text: 'log x' })
    expect(assertTarget(doc, 'Theorem 1', 'theorem')).toMatchObject({
      blocks: [{ content: [{ type: 'text', text: 'Every cover has a finite subcover.' }] }],
    })
    expect(assertTarget(doc, 'Fig. 1', 'figure')).toMatchObject({
      caption: [{ type: 'text', text: 'A finite subcover.' }],
    })
    expect(doc.sections[0].blocks.filter((block) => block.type === 'theorem' || block.type === 'figure')).toHaveLength(2)
    expect(allInlines(doc)).toContainEqual({ type: 'text', text: 'Theorem 1 gives a finite subcover.' })
    expect(allInlines(doc)).toContainEqual({ type: 'text', text: 'Figure 1 shows a finite subcover.' })
  })

  it('indexes numbered PDF expressions without an equality sign', async () => {
    const prose = ['The substitution x = 0 gives (2)', 'A simple comparison x < 1 gives (2)', 'By Lemma 1, x < 1 as in (2)']
    const lines = ['1. Expressions', 'f ( x ) (1)', ...prose, 'x − y (2)', 'x - y', '(3)', 'x 2 (4)', 'ab (5)']
    const doc = await parseReaderPdf({
      pageCount: 1,
      hasText: true,
      outline: [],
      pages: [{ page: 1, label: '1', body: lines.join('\n') }],
    })
    expect(assertTarget(doc, '(1)', 'equation')).toMatchObject({ text: 'f ( x )' })
    expect(assertTarget(doc, '(2)', 'equation')).toMatchObject({ text: 'x − y' })
    expect(assertTarget(doc, '(3)', 'equation')).toMatchObject({ text: 'x - y' })
    expect(assertTarget(doc, '(4)', 'equation')).toMatchObject({ text: 'x 2' })
    expect(assertTarget(doc, '(5)', 'equation')).toMatchObject({ text: 'ab' })
    expect(doc.sections[0].blocks).toContainEqual(
      expect.objectContaining({ type: 'paragraph', content: [{ type: 'text', text: prose.join(' ') }] }),
    )
    expect(doc.sections[0].minutes.original).toBe(doc.sections[0].words / 200 + 2.5)
  })

  it('keeps a numbered PDF heading ending in a parenthesized year', async () => {
    const doc = await parseReaderPdf({
      pageCount: 1,
      hasText: true,
      outline: [],
      pages: [
        {
          page: 1,
          label: '1',
          body: [
            '1. Overview',
            '1.1 Development of C++ (2024)',
            '1.2 Testing x+y = z (2025)',
            '1.3 The survey (2024)',
            '1.4 iOS + Android (2024)',
            '1.5 A Study of x+y = z (2025)',
            '1.6 A New Algorithm for x+y (2026)',
            '1.7 x + y = z (4.12)',
            '1.8 Re(f(z)) = 0 (4.13)',
          ].join('\n'),
        },
      ],
    })
    expect(doc.sections[0].children[0]).toMatchObject({
      kind: 'subsection',
      title: 'Development of C++ (2024)',
      number: '1.1',
    })
    expect(assertTarget(doc, '§1.1', 'heading')).toMatchObject({ page: 1 })
    expect(doc.sections[0].children[1]).toMatchObject({
      kind: 'subsection',
      title: 'Testing x+y = z (2025)',
      number: '1.2',
    })
    expect(doc.sections[0].children[2]).toMatchObject({
      kind: 'subsection',
      title: 'The survey (2024)',
      number: '1.3',
    })
    expect(doc.sections[0].children[3]).toMatchObject({
      title: 'iOS + Android (2024)',
      number: '1.4',
    })
    expect(assertTarget(doc, '§1.5', 'heading')).toMatchObject({ page: 1 })
    expect(assertTarget(doc, '§1.6', 'heading')).toMatchObject({ page: 1 })
    expect(assertTarget(doc, '(4.12)', 'equation')).toMatchObject({
      number: '4.12',
    })
    expect(assertTarget(doc, '(4.13)', 'equation')).toMatchObject({
      number: '4.13',
    })
  })

  it('estimates original minutes by words and displayed equations, with independent section estimates', async () => {
    const doc = await parseReaderDocument(
      file('time.md', '# Title\n\nTwo words.\n\n$$x=1$$\n\n## Child\n\nAnother paragraph.'),
    )
    const [root] = doc.sections
    expect(root.words).toBe(3)
    expect(root.minutes.original).toBe(3 / 200 + 0.5)
    expect(root.minutes.explained).toBe(root.minutes.original * EXPLAINED_TIME_FACTOR)
    expect(CRASH_TIME_FACTOR).toBe(0.1)
    expect(root.minutes.crash).toBe(root.minutes.original * CRASH_TIME_FACTOR)
    expect(root.children[0].minutes.original).toBe(3 / 200)
  })

  it('limits input bytes, sections and blocks and returns structures with warnings', async () => {
    const oversized = file('oversized.md', 'not read')
    Object.defineProperty(oversized, 'size', { value: MAX_SOURCE_FILE_BYTES + 1 })
    await expect(parseReaderDocument(oversized)).resolves.toMatchObject({
      sections: [],
      warnings: ['Reader input exceeds 50 MB.'],
    })
    const cappedSections = await parseReaderDocument(
      file('many.md', '# Heading\n'.repeat(MAX_READER_SECTIONS + 2)),
    )
    expect(cappedSections.sections).toHaveLength(MAX_READER_SECTIONS)
    expect(cappedSections.warnings).toContain('Reader section limit reached (5,000).')
    const cappedBlocks = await parseReaderPdf({
      hasText: true,
      pageCount: 1,
      outline: [],
      pages: [{ page: 1, label: '1', body: 'x = y (1)\n'.repeat(MAX_READER_BLOCKS + 2) }],
    })
    expect(cappedBlocks.sections[0].blocks).toHaveLength(MAX_READER_BLOCKS)
    expect(cappedBlocks.warnings).toContain('Reader block limit reached (200,000).')
  }, 20_000)

  it('keeps large LaTeX inline groups and the text following them', async () => {
    const body = 'Two~words. '.repeat(70_000)
    const source = String.raw`Before.

\textrm{{${body}}}

After.`
    const doc = await parseReaderDocument(file('large-group.tex', source))
    expect(doc.warnings).toEqual([])
    expect(doc.sections[0].words).toBe(140_002)
    expect(doc.sections[0].blocks.at(-1)).toMatchObject({ content: [{ type: 'text', text: 'After.' }] })
  })

  it('warns without throwing for seeded truncations and junk across the file formats', async () => {
    let seed = 0xe310
    const random = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed % n
    }
    const names = ['article.tex', 'two-files.zip', 'book.tar.gz', 'book.epub', 'book.md']
    for (const name of names) {
      const original = fixture(name)
      for (let trial = 0; trial < 10; trial++) {
        const truncated = new Uint8Array(original.subarray(0, random(original.length)))
        const isText = /\.(?:md|tex)$/.test(name)
        const junk = Uint8Array.from([0xff, 0x00, 0x8e, ...Array.from({ length: random(80) }, () => random(256))])
        const junkDoc = await parseReaderDocument(file(name, junk))
        expect(junkDoc.warnings, name + ' junk ' + trial).not.toHaveLength(0)
        if (isText) expect(junkDoc.warnings[0]).toContain('Invalid UTF-8')
        const truncatedDoc = await parseReaderDocument(file(name, truncated))
        expect(Array.isArray(truncatedDoc.sections)).toBe(true)
        if (!isText) expect(truncatedDoc.warnings, name + ' truncation ' + trial).not.toHaveLength(0)
        else {
          // Cutting in the middle of a UTF-8 code point must warn. A cut
          // between tokens can still leave a valid LaTeX or Markdown fragment.
          const invalid = () => new TextDecoder('utf-8', { fatal: true }).decode(truncated)
          try {
            invalid()
          } catch {
            expect(truncatedDoc.warnings[0], name + ' truncation ' + trial).toContain('Invalid UTF-8')
          }
        }
      }
    }
    const validMarkdown = await parseReaderDocument(file('valid.md', '# A complete heading'))
    expect(validMarkdown.sections[0].title).toBe('A complete heading')
    expect(validMarkdown.warnings).toEqual([])
  }, 20_000)
})
