## OS-L30 · Reader documents

Use the exports from `src/reader/doc`. `parseReaderDocument(file)` reads a local book file. `parseReaderPdf(extracted)` builds the same structure from pages and outline already read by PDF.js. Both return a `ReaderDocument` with a section tree, typed blocks, a reference index, and warnings. A reference resolves to a stable section and block ID, with an optional row offset for multi-row equations. The first target is kept when a printed reference is ambiguous. Embedded images are returned as bytes keyed by their archive path.

### Verification

| Requirement | Evidence |
| --- | --- |
| Sections, block types, reference index and time estimates | `tests/unit/reader/documents.test.ts` asserts the trees, target locations and the supported block types. Original minutes count prose at 200 words a minute and add 30 seconds per display. Explained and Crash use 1.5× and 0.4× the original. Each estimate covers the section's own blocks, including blocks inside lists, proofs and theorems. |
| PDF outline, numbered heading fallback, ranges and patterned blocks | The PDF page and outline fixture verifies headings on the same page, inclusive physical page ranges, and numbered theorems, definitions, lemmas, equations and captions. A separate test omits the outline. Chromium also read the checked-in `sample.pdf` through PDF.js and the Reader worker. PDF equations keep their extracted text, with a TeX string when the extraction contains an explicit TeX command. |
| LaTeX sections, environments, references, links, figures, footnotes and macros | The standalone article fixture verifies nested sections, shared theorem counters, starred environments, numbered equation rows, forward references, a bibliography, links, figures, footnotes and all four macro declarations. The inline math test verifies reference substitution, optional macro arguments and warning with verbatim preservation of unknown math commands. |
| ZIP and gzip/ustar | The two-file ZIP fixture verifies main-file selection and nested relative input. The gzip/ustar fixture verifies a separate bibliography, an embedded image and recovery from a cyclic include. Archive members stay in memory. Expansion is capped at 200 MiB and 10,000 entries. |
| EPUB and Markdown | The EPUB 3 fixture verifies OPF spine order, navigation, resolved chapter anchors, sanitized XHTML including MathML, an image and a footnote. The Markdown fixture verifies headings, inline and display TeX, and that fenced code is preserved. |
| Limits and worker execution | Unit tests exercise the 50 MB input limit, the 5,000-section limit and the 200,000-block limit. The worker tests verify dispatch at 256 KiB, dispatch of compact archives and worker cleanup. Chromium used real workers for large Markdown, EPUB, ZIP, gzip/ustar and PDF. The window handles EPUB's inert DOM parsing and DOMPurify sanitization while the worker handles the archive and builds the document. |
| Tolerant reads | Seeded truncation and junk tests exercise all the fixture formats. Malformed data returns a partial or empty document with warnings when the parser detects damage. |

Nothing left.
