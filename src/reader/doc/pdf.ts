import type { IngestResult, OutlineItem } from '../../pdf/parse'
import { DocumentBuilder, textInline } from './document'
import { headingKind, headingNumber, theoremKind, theoremNames } from './headings'
import type { ReaderBlock } from './types'

const numberedBox =
  /^(?<kind>theorem|definition|lemma|proposition|corollary|example|exercise|remark)\s+(?<number>\d+(?:\.\d+)*)(?:\s*\((?<title>[^()\n]+)\))?(?:\s*(?<separator>[:.])\s*|\s+|$)(?<body>.*)$/i
const figureCaption =
  /^(?:fig\.?|figure)\s+(?<number>\d+(?:\.\d+)*)(?:\s*(?<separator>[:.])\s*|\s+|$)(?<body>.*)$/i
const continuesProse = /^\p{Ll}{2,}\s+\p{L}/u
const equationNumber = /^(.*?)\s*\((\d+(?:\.\d+)*[a-z]?)\)\s*$/i
const bareExpression = /^(?:\p{L}\s*\(\s*[\p{L}\p{N}]+(?:\s*,\s*[\p{L}\p{N}]+)*\s*\)|[\p{L}\p{N}]\s*-\s*[\p{L}\p{N}]|\p{L}{1,2}(?:\s+\p{N}+)?|\p{N}+)$/u
const namedFunction = /^(?:sin|cos|tan|cot|sec|csc|log|ln|exp|lim|max|min|det)(?:\s+[\p{L}\p{N}]+|\s*\([^()]+\))$/u
const startsWithProse = /^(?:(?:[Ff]or|[Ii]f|[Ww]hen|[Ss]ince|[Ss]ee|[Uu]sing)\s|\p{Lu}\p{Ll}*\s+\p{Lu}?\p{Ll}{2,}\s+[\p{L}\p{N}])/u
const shortProse = /^(?:as|at|by|in|of|on|to)$/i
const looksMathematical = (line: string) =>
  !startsWithProse.test(line) &&
  ((bareExpression.test(line) && !shortProse.test(line)) ||
    namedFunction.test(line) ||
    /^(\|{1,2})[^|]+\1$/.test(line) ||
    /[=<>±−×÷∫∑∏√∈≈≤≥^_]|\\[a-zA-Z]|[\p{L}\p{N})]\s*\+\s*[\p{L}\p{N}(]/u.test(line))
// A title word is separated from the rest of the line. Function calls such as Re(z) stay with the equation.
function hasProseTitle(title: string, number: string) {
  const lead = title.replace(/^(?:an?|the)\s+/i, '')
  // A subsection number and a final year distinguish the reported dated title from a function call.
  if (number.includes('.') && /^\p{Lu}[\p{Ll}\p{M}]{2,}\s+\(.+\)\s+\([12]\d{3}\)$/u.test(lead)) return true
  return /^(?=[\p{L}\p{M}]*\p{Lu})\p{L}[\p{L}\p{M}]{2,}\s+(?![\s(])|^\p{L}{2,}\s+\p{L}{2,}\s+\p{L}/u.test(lead)
}
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

// Appendix letters are useful when aligning a bookmark with its printed heading.
// Keep them out of the outline-free detector, where "A ..." may be ordinary prose.
function outlineHeadingNumber(text: string): ReturnType<typeof headingNumber> {
  const numbered = headingNumber(text)
  if (numbered.number) return numbered
  const appendix = /^([A-Z](?:\.\d+)*)(?:[.:]\s*|\s+)(\S.*)$/.exec(text)
  return appendix ? { title: appendix[2].trim(), number: appendix[1] } : numbered
}

function heading(
  builder: DocumentBuilder,
  title: string,
  level: number,
  page: number,
  fromOutline: boolean,
  chapter?: string,
  number = headingNumber(title),
) {
  const depth = Math.max(0, level)
  const parts = number.number?.split('.') ?? []
  const kind =
    number.prefix === 'part'
      ? 'part'
      : number.prefix === 'chapter'
        ? 'chapter'
        : number.prefix === 'section' || number.prefix === '§'
          ? 'section'
          : parts.length > 1
            ? parts.length === 2 && parts[0] === chapter
              ? 'section'
              : 'subsection'
            : fromOutline && !number.number
              ? headingKind(depth)
              : depth > 1
                ? 'subsection'
                : 'section'
  const section = builder.section(level, kind, number.title, { page, number: number.number })
  if (!section) return
  const block = builder.add({ type: 'heading', level: depth + 1, content: textInline(title) }, undefined, page)
  if (block && number.number) {
    builder.target(
      block,
      [`§${number.number}`, `${kind === 'chapter' ? 'Chapter' : 'Section'} ${number.number}`],
      {
        number: number.number,
        name: kind === 'chapter' ? 'Chapter' : 'Section',
        title: number.title,
      },
    )
  }
}

function placeOutline(items: OutlineItem[], lines: string[]) {
  const markers = new Map<number, (OutlineItem & { end: number; numbering: ReturnType<typeof headingNumber> })[]>()
  if (!items.length) return markers
  const headings = lines.map(headingNumber)
  const positions = new Map<string, { at: number; heading: ReturnType<typeof headingNumber> }[]>()
  // Exhaust literal matches before trying appendix aliases of earlier prose lines.
  for (const appendix of [false, true]) {
    headings.forEach((heading, i) => {
      const candidate = appendix ? outlineHeadingNumber(lines[i]) : heading
      if (appendix && candidate.number === heading.number) return
      const key = normalize(candidate.title).split(' ', 1)[0]
      const matches = positions.get(key) ?? []
      matches.push({ at: i, heading: candidate })
      positions.set(key, matches)
    })
  }
  let offset = 0
  for (const item of items) {
    const { title, number } = headingNumber(item.title)
    const key = normalize(title)
    let at = offset
    let end = offset
    let printed = item.title
    let numbering = headingNumber(item.title)
    for (const { at: i, heading } of positions.get(key.split(' ', 1)[0]) ?? []) {
      if (i < offset || (number && heading.number && heading.number !== number)) continue
      let candidate = normalize(heading.title)
      let next = i + 1
      // Printed headings can wrap even when the bookmark title is a single line.
      while (next < lines.length && lines[next] && key.startsWith(candidate + ' '))
        candidate += ' ' + normalize(lines[next++])
      if (candidate !== key) continue
      at = i
      end = next
      printed = lines.slice(i, end).join(' ')
      numbering = { ...heading, title }
      break
    }
    // PDF.js may put a part or chapter number on its own line above the heading.
    if (at > offset && !headings[at].number) {
      const previous = headings[at - 1]
      if (previous.title === lines[at - 1] && (previous.prefix === 'chapter' || previous.prefix === 'part')) {
        at--
        printed = lines[at] + ' ' + printed
        numbering = headingNumber(printed)
      }
    }
    const existing = markers.get(at) ?? []
    existing.push({ ...item, title: number ? item.title : printed, end, numbering: number ? headingNumber(item.title) : numbering })
    markers.set(at, existing)
    offset = end
  }
  return markers
}

function detectedHeading(line: string, insideContent: boolean) {
  const number = headingNumber(line)
  if (!number.number || line.length > 160 || /[.]$/.test(number.title)) return
  const listNumber = !number.prefix && !number.number.includes('.') && /^\d+[.:]/.test(line)
  // Accept emphatic word titles while leaving numeric prose and factorials in the body.
  if (/!$/.test(number.title) && (insideContent || listNumber ||
    !/^\p{Lu}[\p{L}\p{M}]{2,}(?:\s+[\p{L}\p{M}]+)*!$/u.test(number.title))) return
  // A bare single number can also start a list. Require title casing when
  // it is followed by list punctuation and has no explicit section prefix.
  if (listNumber && !/^\p{Lu}/u.test(number.title)) return
  const level = number.prefix === 'part' ? -1 : number.prefix === 'chapter' ? 0 : number.number.split('.').length
  return { level, number: number.number, title: number.title }
}

export function buildPdf(extracted: IngestResult, builder: DocumentBuilder) {
  const outline = new Map<number, OutlineItem[]>()
  for (const item of extracted.outline) {
    if (!Number.isInteger(item.page) || item.page < 1 || item.page > extracted.pageCount || !item.title.trim())
      continue
    const items = outline.get(item.page) ?? []
    items.push(item)
    outline.set(item.page, items)
  }
  if (!extracted.pages.some((page) => page.body.trim())) builder.warn('No selectable PDF text was available.')

  let chapter: string | undefined
  for (const page of extracted.pages) {
    if (builder.full) break
    const lines = page.body.split(/\r?\n/).map((line) => line.trim())
    const markers = placeOutline(outline.get(page.page) ?? [], lines)
    let paragraph: string[] = []
    let container: ReaderBlock[] | undefined
    let caption: Extract<ReaderBlock, { type: 'figure' }> | undefined
    const flush = () => {
      if (paragraph.length && caption) caption.caption.push(...textInline(` ${paragraph.join(' ')}`))
      else if (paragraph.length)
        builder.add({ type: 'paragraph', content: textInline(paragraph.join(' ')) }, container, page.page)
      paragraph = []
    }
    for (let i = 0; i <= lines.length && !builder.full; i++) {
      const bookmarks = markers.get(i)
      if (bookmarks) {
        flush()
        caption = container = undefined
        for (const bookmark of bookmarks) {
          const printed = headingNumber(bookmark.title)
          if (printed.prefix === 'chapter') chapter = printed.number
          else if (bookmark.level === 0 || printed.prefix === 'part') chapter = undefined
          heading(builder, bookmark.title, bookmark.level, page.page, true, chapter, bookmark.numbering)
        }
        const end = bookmarks.at(-1)!.end
        if (end > i) {
          i = end - 1
          continue
        }
      }
      const line = lines[i]
      if (!line) {
        flush()
        caption = container = undefined
        continue
      }
      const boxMatch = numberedBox.exec(line)?.groups
      const box =
        boxMatch && (boxMatch.title || boxMatch.separator || !continuesProse.test(boxMatch.body)) ? boxMatch : undefined
      const figureMatch = figureCaption.exec(line)?.groups
      const figure =
        figureMatch && (figureMatch.separator || !continuesProse.test(figureMatch.body)) ? figureMatch : undefined
      const possibleEquation = equationNumber.exec(line)
      const equation =
        possibleEquation && (!possibleEquation[1] || looksMathematical(possibleEquation[1]))
          ? possibleEquation
          : null
      const proof = /^(proof)(?:\s*\(([^()]+)\))?(?:[.:]\s*|\s*$)(.*)$/i.exec(line)
      const found = outline.size || box || figure || proof ? undefined : detectedHeading(line, !!(container || caption))
      if (found && (!equation || hasProseTitle(found.title, found.number))) {
        flush()
        caption = container = undefined
        if (found.level <= 0) chapter = found.level === 0 ? found.number : undefined
        heading(builder, line, found.level, page.page, false, chapter)
      } else if (box) {
        flush()
        const kind = theoremKind(box.kind)!
        const { number, title, body } = box
        container = []
        caption = undefined
        const block = builder.add(
          { type: 'theorem', kind, number, title, blocks: container },
          undefined,
          page.page,
        )
        if (block)
          builder.target(block, [`${theoremNames[kind]} ${number}`], { name: theoremNames[kind], number, title })
        if (body) paragraph.push(body)
      } else if (proof) {
        flush()
        caption = undefined
        container = []
        builder.add({ type: 'proof', title: proof[2], blocks: container }, undefined, page.page)
        if (proof[3]) paragraph.push(proof[3])
      } else if (figure) {
        flush()
        const { number, body } = figure
        container = undefined
        caption = builder.add({ type: 'figure', caption: textInline(body), number }, undefined, page.page)
        if (caption) builder.target(caption, [`Fig. ${number}`, `Figure ${number}`], { name: 'Figure', number })
      } else if (equation) {
        const [, inline, number] = equation
        const previous = paragraph.at(-1)
        const text = inline || (previous && looksMathematical(previous) ? paragraph.pop() : undefined)
        flush()
        const tex = text && /\\[A-Za-z]+/.test(text) ? text : undefined
        const block = builder.add({ type: 'equation', text, tex, number }, container, page.page)
        if (block) builder.target(block, [`(${number})`], { name: 'Equation', number })
        caption = undefined
      } else {
        paragraph.push(line)
      }
    }
    // Pages before a first bookmark stay unassigned if they contain no selectable text.
    builder.page(page.page)
  }
}
