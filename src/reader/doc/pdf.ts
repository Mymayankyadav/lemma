import type { IngestResult, OutlineItem } from '../../pdf/parse'
import { DocumentBuilder, textInline } from './document'
import { headingKind, headingNumber, theoremKind, theoremNames } from './headings'
import type { ReaderBlock } from './types'

const numberedBox =
  /^(theorem|definition|lemma|proposition|corollary|example|exercise|remark)\s+(\d+(?:\.\d+)*)(?:\s*\(([^()\n]+)\))?\s*[:.]?\s*(.*)$/i
const figureCaption = /^(?:fig\.?|figure)\s+(\d+(?:\.\d+)*)(?:\s*[:.]\s*|\s+|$)(.*)$/i
const equationNumber = /^(.*?)\s*\((\d+(?:\.\d+)*[a-z]?)\)\s*$/i
const bareExpression = /^(?:\p{L}\s*\(\s*[\p{L}\p{N}]+(?:\s*,\s*[\p{L}\p{N}]+)*\s*\)|[\p{L}\p{N}]\s*-\s*[\p{L}\p{N}]|\p{L}{1,2}(?:\s+\p{N}+)?|\p{N}+)$/u
const startsWithProse = /^\p{Lu}\p{Ll}*\s+\p{Lu}?\p{Ll}{2,}\s+[\p{L}\p{N}]/u
const shortProse = /^(?:as|at|by|in|of|on|to)$/i
const looksMathematical = (line: string) =>
  !startsWithProse.test(line) &&
  ((bareExpression.test(line) && !shortProse.test(line)) ||
    /[=<>±−×÷∫∑∏√∈≈≤≥^_]|\\[a-zA-Z]|[\p{L}\p{N})]\s*\+\s*[\p{L}\p{N}(]/u.test(line))
// A title word is separated from the rest of the line. Function calls such as Re(z) stay with the equation.
function hasProseTitle(title: string) {
  const lead = title.replace(/^(?:an?|the)\s+/i, '')
  return /^(?=[\p{L}\p{M}]*\p{Lu})\p{L}[\p{L}\p{M}]{2,}\s+(?![\s(])|^\p{L}{2,}\s+\p{L}{2,}\s+\p{L}/u.test(lead)
}
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

function heading(
  builder: DocumentBuilder,
  title: string,
  level: number,
  page: number,
  fromOutline: boolean,
  chapter?: string,
) {
  const number = headingNumber(title)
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
  const markers = new Map<number, (OutlineItem & { end: number })[]>()
  if (!items.length) return markers
  const headings = lines.map(headingNumber)
  const positions = new Map<string, number[]>()
  headings.forEach(({ title }, i) => {
    const key = normalize(title)
    const matches = positions.get(key) ?? []
    matches.push(i)
    positions.set(key, matches)
  })
  let offset = 0
  for (const item of items) {
    const { title, number } = headingNumber(item.title)
    const match = positions.get(normalize(title))?.find(
      (i) => i >= offset && (!number || !headings[i].number || headings[i].number === number),
    )
    let at = match ?? offset
    let printed = match === undefined ? item.title : lines[match]
    // PDF.js may put a part or chapter number on its own line above the heading.
    if (match !== undefined && match > offset && !headings[match].number) {
      const previous = headings[match - 1]
      if (previous.title === lines[match - 1] && (previous.prefix === 'chapter' || previous.prefix === 'part')) {
        at = match - 1
        printed = lines[at] + ' ' + printed
      }
    }
    const end = match === undefined ? offset : match + 1
    const existing = markers.get(at) ?? []
    existing.push({ ...item, title: number ? item.title : printed, end })
    markers.set(at, existing)
    offset = end
  }
  return markers
}

function detectedHeading(line: string) {
  const number = headingNumber(line)
  if (!number.number || line.length > 160 || /[.!?]$/.test(number.title)) return
  // A bare single number can also start a list. Require title casing when
  // it is followed by list punctuation and has no explicit section prefix.
  if (!number.prefix && !number.number.includes('.') && /^\d+[.:]/.test(line) && !/^\p{Lu}/u.test(number.title))
    return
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
          heading(builder, bookmark.title, bookmark.level, page.page, true, chapter)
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
      const box = numberedBox.exec(line)
      const figure = figureCaption.exec(line)
      const possibleEquation = equationNumber.exec(line)
      const equation =
        possibleEquation && (!possibleEquation[1] || looksMathematical(possibleEquation[1]))
          ? possibleEquation
          : null
      const proof = /^(proof)(?:\s*\(([^()]+)\))?(?:[.:]\s*|\s*$)(.*)$/i.exec(line)
      const found = outline.size || box || figure || proof ? undefined : detectedHeading(line)
      if (found && (!equation || hasProseTitle(found.title))) {
        flush()
        caption = container = undefined
        if (found.level <= 0) chapter = found.level === 0 ? found.number : undefined
        heading(builder, line, found.level, page.page, false, chapter)
      } else if (box) {
        flush()
        const kind = theoremKind(box[1])!
        const [, , number, title, body] = box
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
        const [, number, body] = figure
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
