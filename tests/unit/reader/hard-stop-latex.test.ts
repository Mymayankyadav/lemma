import { readFileSync } from 'node:fs'
import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { parseReaderDocument } from '../../../src/reader/doc'

describe('LaTeX Reader regressions', () => {
  it('selects the archive manuscript when an included file prints a literal document class', async () => {
    const bytes = new Uint8Array(readFileSync('tests/fixtures/reader/verbatim-documentclass.zip'))
    const doc = await parseReaderDocument(new File([bytes], 'verbatim-documentclass.zip'))

    expect(doc.sections.map(({ number, title }) => [number, title])).toEqual([
      ['1', 'Manuscript'],
      ['2', 'Included'],
    ])
    expect(doc.sections[1].blocks).toContainEqual(
      expect.objectContaining({ type: 'code', text: String.raw`\documentclass{article}` }),
    )
    expect(doc.warnings).toEqual([])
  })

  it('keeps a citation postnote in display math alongside the resolved bibliography number', async () => {
    const source = String.raw`\documentclass{article}
\usepackage{amsmath}
\begin{document}
\[\text{See \cite[p. 9]{source}.}\]
\begin{thebibliography}{1}
\bibitem{source} Source.
\end{thebibliography}
\end{document}`
    const doc = await parseReaderDocument(new File([source], 'citation.tex'))
    const equation = doc.sections[0]?.blocks.find((block) => block.type === 'equation')

    expect(equation?.tex).toBe(String.raw`\text{See \text{[1, p. 9]}.}`)
    expect(() => katex.renderToString(equation!.tex!, { throwOnError: true })).not.toThrow()
    expect(doc.warnings).toEqual([])
  })
})
