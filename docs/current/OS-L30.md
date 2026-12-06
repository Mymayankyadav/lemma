## OS-L30 · Reader documents

Use the exports from `src/reader/doc`. `parseReaderDocument(file)` reads a local book file. `parseReaderPdf(extracted)` builds the same structure from pages and outline already read by PDF.js. Both return a `ReaderDocument` with a section tree, typed blocks, a reference index, and warnings. A reference resolves to a stable section and block ID, with an optional row offset for multi-row equations. The first target is kept when a printed reference is ambiguous. Embedded images are returned as bytes keyed by their archive path.

### Hard-stop continuation · R-OS-L30-6dad738-1

Agent: chat-739284#p6xq. Starting head: 6dad738a708ebc49e76e649d9e0bcc99937b17bb.

This continuation applies REVIEW.md, "Hard stop from the third review", to the twelve findings in the [Rework verdict](https://github.com/Mymayankyadav/lemma/pull/2003#issuecomment-7454398367). The newest Control note (6 December 2026, 08:15 UTC) was read. The explicit hard stop supersedes that note's earlier fidelity bar.

Only three findings qualify as H2: selecting the included LaTeX file instead of the manuscript omits authored sections; a citation inside display TeX drops its authored page locator; a linked Markdown image loses its image path and caption. These are the only repairs in this continuation, each with a regression test. The other nine findings preserve the content and concern numbering, reference/format fidelity, or heuristic edge cases; their reproductions are recorded below without changing their implementation.

The three H2 losses are repaired:

| Finding | Repair | Regression evidence |
| --- | --- | --- |
| 1 · LaTeX archive loses manuscript content | Main-file selection scans real commands while skipping verbatim content. | tests/unit/reader/hard-stop-latex.test.ts: "selects the archive manuscript when an included file prints a literal document class"; deterministic verbatim-documentclass.zip preserves both numbered sections and the literal code. |
| 4 · Display citation loses its page locator | Returned TeX retains the citation postnote beside the resolved bibliography number. | hard-stop-latex.test.ts: "keeps a citation postnote in display math alongside the resolved bibliography number"; asserts [1, p. 9] and successful KaTeX rendering. |
| 12 · Linked Markdown image loses image data | Paragraph links lift images into existing figure blocks, retaining image path, caption, alt text, link target and surrounding text. The same loss through emphasis/strong wrappers is covered. | tests/unit/reader/hard-stop-markdown.test.ts: image/caption/destination, fragment links with surrounding text, formatted links, and filtering both destinations through the existing safeLink. |

All three original reproductions were run against 6dad738 and failed before the repairs. The formatted-link reproduction also failed before its fix. Six focused regression tests pass on the completed implementation.

Verification for this continuation:

- npm test -- tests/unit/reader tests/unit/pdf tests/unit/mcp4/pdf-pages.test.ts --maxWorkers 1: 75 tests passed in 10 files, including every existing Reader fixture and the six new regressions.
- node scripts/ci/lint.mjs: passed (2,781 files).
- node scripts/v7/check-kit.mjs: passed.
- git diff --check a0e869360b2a7e3141fb17891d7b1b2f08f3e339: passed.
- npm run build: passed, including TypeScript, the production Vite build, PWA release checks and all 55 release-asset checks.

Self-review: two rounds by tests_review (GPT-6.2 Sol Max), which wrote none of the implementation or tests and reviewed the complete diff against a0e869. It independently reproduced the three original losses and verified the repairs. No H1–H4 blockers remain. The final round also checked the linked-image formatting and URL filtering delta.

Nothing left in the H1–H4 repair brief. The fourteen exact Harden gaps below are intentionally retained under the hard-stop rule.

### Reviewer fix · R-OS-L30-db214e2-1

Markdown paragraph images now retain their image path and caption when emphasis surrounds the image or the entire image link. The linked case keeps the destination and surrounding formatted prose. The two regressions in tests/unit/reader/hard-stop-markdown.test.ts cover both placements.

### Verification

| Requirement | Evidence |
| --- | --- |
| Sections, block types, reference index and time estimates | `tests/unit/reader/documents.test.ts` asserts the trees, target locations and the supported block types. Original minutes count prose at 200 words a minute and add 30 seconds per display, including displays inside table cells. Explained and Crash use 1.5× and 0.1× the original. Each estimate covers the section's own blocks, including blocks inside lists, proofs and theorems. |
| PDF outline, numbered heading fallback, ranges and patterned blocks | The PDF page and outline fixture verifies headings on the same page, inclusive physical page ranges, and numbered theorems, definitions, lemmas, equations and captions. The outline-free cases verify headings with mathematical punctuation and a parenthesized year alongside numbered equations with function calls. Chromium also read the checked-in `sample.pdf` through PDF.js and the Reader worker. PDF equations keep their extracted text, with a TeX string when the extraction contains an explicit TeX command. |
| LaTeX sections, environments, references, links, figures, footnotes and macros | The standalone article fixture verifies nested sections, shared theorem counters, starred environments, numbered equation rows, forward references, a bibliography, links, figures, footnotes and all four macro declarations. KaTeX reads the returned macro map directly and consumes unused declared arguments. Tests cover source-time macro bindings in ordinary text and in figure captions and footnotes. Table tests verify that each numbered caption advances the table counter and references its own rows, including two captions in the same float. Additional cases verify reference substitution inside TeX, source line wrapping, resolved titles, optional macro arguments, starred alignment line breaks with spacing, literal next-row stars and preservation of unknown commands. |
| ZIP and gzip/ustar | Two two-file ZIP fixtures verify main-file selection, relative input, inclusion inside numbered equation and align environments, and paragraph continuity at include boundaries. The gzip/ustar fixture verifies both main-relative and containing-file-relative paths, a separate bibliography, a custom theorem name, multiple images in source order, a relative image in an included footnote and recovery from a cyclic include. Archive members stay in memory. Expansion is capped at 200 MiB and 10,000 entries. |
| EPUB and Markdown | The EPUB 3 fixtures verify OPF spine order, navigation groups, UTF-16 package and chapter decoding, preserved source headings, sanitized namespace-prefixed MathML in links and figures, display MathML and images inside inline wrappers, table-cell anchors, embedded images and footnotes in both asides and list items. `nav-anchors.epub` verifies that TOC fragments and chapter links for IDs on headings, bodies, and inline anchors resolve to chapter headings when DOMPurify removes the ID. The slice test verifies that an ID recovered for navigation stays out of serialized MathML. The Markdown fixture verifies headings, inline and display TeX, and that fenced code is preserved. |
| Limits and worker execution | Unit tests exercise the 50 MB input limit, the 5,000-section limit and the 200,000-block limit. The worker tests verify dispatch at 256 KiB, dispatch of compact archives and worker cleanup. Chromium used real workers for large Markdown, EPUB, ZIP, gzip/ustar and PDF. A separate Vite production build of the Reader entry verified the built EPUB and PDF workers under the app base path. The worker partitions and rejoins EPUB markup. The window parses and sanitizes one bounded slice at a time. `epub-slices.test.ts` verifies slice size, structure, CRLF, text, MathML namespaces, and body anchors after a split in the head. In Chromium a 4.88 MB chapter retained all 19,758 blocks through 501 XHTML sanitization calls. The longest call took 11.5 ms and the browser recorded no long tasks during the read. |
| Tolerant reads | Seeded truncation and junk tests check warnings per corrupt archive or invalid UTF-8 input and allow valid text fragments. Damaged PDF cases exercise the PDF file entry point. Malformed data returns a partial or empty document with warnings when the parser detects damage. |

The LaTeX regressions cover literal table commands, bracketed content, and theorem counters scoped to other theorems. PDF text regressions cover numbered expressions and distinguish references in prose from equation numbers. The Markdown link test checks Unicode heading fragments. The EPUB book fixture checks that a table caption keeps its text and emphasis through sanitization. Large inline content was verified with a LaTeX unit test and a Chromium EPUB worker check that kept all 260,000 inline entries and the paragraph that followed.

Tests also verify PDF bookmarks aligned to visible headings, standard LaTeX book numbering and paragraph boundaries after comments, Markdown emphasis around TeX, and EPUB grouped definitions and line breaks in code.

The regression cases cover wrapped PDF headings, question headings, numbered function displays, and prose references before declarations. The LaTeX article checks the single number attached to a multline display and the counter for numeric citations. The EPUB spine navigation fixture checks readable table-of-contents blocks and the printed number on a heading with an unnumbered nav label.

### Known gaps (Harden)

Control assigned the following cases to Harden. [OS-L30 triage](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L30.md)

1. **Explicit LaTeX macro groups.** Define `\newcommand{\quantity}{x}`, then read `$\quantity$ \begingroup\renewcommand{\quantity}{z}$\quantity$\endgroup $\quantity$`. KaTeX with the Reader document gives `x`, `z`, `z`. The final formula should use the outer binding `x`.
2. **Block environments in LaTeX brace groups.** Read `{\begin{equation}\label{eq:group}x=1\end{equation}}`. The source appears as inline content and the `eq:group` target and display reading time are missing.
3. **LaTeX theorem labels after a nested display.** Declare `\newtheorem{thm}{Theorem}`, add one numbered equation, then read `\begin{thm}\begin{equation}x=1\end{equation}\label{thm:after}\end{thm}\ref{thm:after}`. The reference points to the nested equation and reads `2`. It should point to Theorem 1 and read `1`.
4. **LaTeX `\notag` in `multline`.** Read `\begin{multline}a+b\\=c\notag\end{multline}` before a labeled `equation`. The following equation is numbered `(2)`. Its number should be `(1)`.
5. **Outline-free PDF headings with mathematical punctuation.** Read an outline-free page containing `1. Overview` followed by `1.1 Graphs (A+B) (2024)`. The second line is indexed as equation `(2024)` and the subsection target `§1.1` is missing.


The following nine findings from order R-OS-L30-6dad738-1 are also assigned to Harden by the hard-stop rule. File and line locations refer to reviewed head 6dad738. These cases are not repaired by this continuation.

6. **Numbered LaTeX item labels (verdict finding 2; src/reader/doc/latex.ts:734).** In a stock article with hyperref loaded, reproduce with the following body. Both label targets point to the section heading, and the last reference reads "Section 1" instead of "item 2". Ordinary list contents survive; item-specific reference fidelity is outside this hard-stop repair.
   ~~~tex
   \section{Items}
   \begin{enumerate}
   \item\label{it:first} First item.
   \item\label{it:second} Second item.
   \end{enumerate}
   \autoref{it:second}
   ~~~

7. **Explicit LaTeX footnote marks (verdict finding 3; src/reader/doc/latex-inline.ts:189 and latex.ts:336).** In a stock article, read the following body. The Reader numbers these notes 1, 2, 3; pdfLaTeX prints 1, 7, 2. Labels inside the notes follow the Reader's incorrect numbers. Note text remains present; this is numbering fidelity.
   ~~~tex
   \section{Notes}
   A\footnote{First\label{fn:first}}
   B\footnote[7]{Special\label{fn:special}}
   C\footnote{Last\label{fn:last}}
   \ref{fn:first}, \ref{fn:special}, \ref{fn:last}
   ~~~

8. **PDF display/prose detection (verdict finding 5; src/reader/doc/pdf.ts:12,184).** Compile a stock article containing numbered equation environments whose bodies are |x| and \det A, then read it through PDF.js and the Reader worker. The expressions remain in paragraphs and their equation targets are missing. Separately, put the following prose before its display: the prose is classified as another equation and takes the (1) reference target. These are pattern-detector misses; the extracted text remains present.
   ~~~tex
   For $x=0$ see \eqref{eq:check}
   \begin{equation}\label{eq:check}x=0\end{equation}
   ~~~

9. **PDF exclamation and appendix headings (verdict finding 6; src/reader/doc/pdf.ts:74,121).** Compile an outline-free stock article with \section{Introduction!}; after PDF.js extraction the section and §1 target are missing. In a stock article using hyperref, put ordinary prose before \appendix\section{Auxiliary results}\subsection{Examples}. The Reader omits §A and §A.1 and assigns preceding prose to the appendix subsection. Text is retained; these are heading/outline matching and numbering cases.

10. **EPUB TOC parent across auxiliary spine content (verdict finding 7; src/reader/doc/epub.ts:75,231).** Make an EPUB 3 whose linked TOC has "Part I. Basics" as parent of "Introduction". Place an auxiliary XHTML item with linear="no" between the part and introduction in the OPF spine; link that page from the book but omit it from the TOC. Introduction becomes a child of the auxiliary page instead of the linked part. This navigation placement falls outside the ordinary fixture; its content survives.

11. **EPUB spacer before a pending TOC heading (verdict finding 8; src/reader/doc/epub.ts:415).** Use a filename-only TOC entry labelled "Introduction", and begin its chapter with the following XHTML. The Reader creates two nested Introduction sections and resolves the chapter path and #intro to different blocks. This is a pending-heading matching case; the visible chapter text survives.
   ~~~html
   <p>&#160;</p><h1 id="intro">1 Introduction</h1>
   ~~~

12. **EPUB anchor around a figure image (verdict finding 9; src/reader/doc/epub.ts:460).** Use the following figure and a chapter link to #fig-one. The image and caption survive and Fig. 1 resolves to the figure, but the wrapper anchor is not bound and the chapter link remains unresolved. This is reference fidelity for the wrapper placement.
   ~~~html
   <figure><a id="fig-one"><img src="dot.png" alt="A dot"/></a><figcaption>Figure 1. A dot.</figcaption></figure>
   <p><a href="#fig-one">See the figure.</a></p>
   ~~~

13. **EPUB MathML annotation in a heading (verdict finding 10; src/reader/doc/epub-dom.ts:47).** Read an EPUB chapter with the heading below. DOMPurify unwraps the annotation into text, so the heading title becomes "An expression: x+yx+y". Presentation MathML survives and the unwanted suffix is plain text; this is duplicate formatting, not unsanitized HTML.
   ~~~html
   <h1>An expression: <math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mi>x</mi><mo>+</mo><mi>y</mi></mrow><annotation encoding="application/x-tex">x+y</annotation></semantics></math></h1>
   ~~~

14. **Markdown entities and reference definitions (verdict finding 11; src/reader/doc/markdown.ts:180,319).** Read the following Markdown. The first title keeps the literal entity instead of Café, so the Contents link stays unresolved. The reference definition becomes a visible paragraph and increases the word count and reading-time estimate. The source text is retained; these are character-reference/link-definition fidelity cases beyond the listed plain heading/math fixture.
   ~~~markdown
   # Caf&eacute;
   [Contents](#café)

   ## Chapter B
   [Chapter B][chapter-b]

   [chapter-b]: #chapter-b
   ~~~
