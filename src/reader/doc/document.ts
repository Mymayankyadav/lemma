import type {
  BlockContent,
  ReaderBlock,
  ReaderDocument,
  ReaderFormat,
  ReaderInline,
  ReaderLocation,
  ReaderSection,
  ReaderSectionKind,
  ReferenceStyle,
} from './types'

export const MAX_READER_SECTIONS = 5_000
export const MAX_READER_BLOCKS = 200_000
export const EXPLAINED_TIME_FACTOR = 1.5
export const CRASH_TIME_FACTOR = 0.1

const MAX_WARNINGS = 100
const words = (text: string) => {
  let count = 0
  for (const _word of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’‐-][\p{L}\p{N}\p{M}]+)*/gu)) count++
  return count
}

export const textInline = (text: string): ReaderInline[] => (text ? [{ type: 'text', text }] : [])

function inlineText(inlines: ReaderInline[], includeMath: boolean): string {
  return inlines
    .map((inline) => {
      switch (inline.type) {
        case 'emphasis':
        case 'strong':
        case 'link':
          return inlineText(inline.content, includeMath)
        case 'math':
          return includeMath ? inline.tex : ' '
        case 'mathml':
          return includeMath ? inline.text || ' ' : ' '
        case 'reference':
          return inline.content ? inlineText(inline.content, includeMath) : inline.text
        default:
          return inline.text
      }
    })
    .join('')
}

export const plainText = (inlines: ReaderInline[]) => inlineText(inlines, true)

function blockWords(block: ReaderBlock): number {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return words(inlineText(block.content, false))
    case 'figure':
      return words(inlineText(block.caption, false)) + words(inlineText(block.body ?? [], false))
    case 'table':
      return block.rows.reduce(
        (sum, row) => sum + row.reduce((total, cell) => total + words(inlineText(cell, false)), 0),
        words(inlineText(block.caption ?? [], false)),
      )
    case 'theorem':
    case 'proof':
    case 'code':
      return words(block.type === 'code' ? block.text : (block.title ?? ''))
    default:
      return 0
  }
}

function inlineDisplays(content: ReaderInline[]): number {
  let count = 0
  for (const item of content) {
    if (item.type === 'math' || item.type === 'mathml') count += item.display ? 1 : 0
    else if ('content' in item && item.content) count += inlineDisplays(item.content)
  }
  return count
}

function blockDisplays(block: ReaderBlock): number {
  switch (block.type) {
    case 'equation':
      return 1
    case 'heading':
    case 'paragraph':
      return inlineDisplays(block.content)
    case 'figure':
      return inlineDisplays(block.caption) + inlineDisplays(block.body ?? [])
    case 'table':
      return block.rows.reduce(
        (sum, row) => sum + row.reduce((total, cell) => total + inlineDisplays(cell), 0),
        inlineDisplays(block.caption ?? []),
      )
    default:
      return 0
  }
}

interface Target {
  location: ReaderLocation
  number?: string
  name?: string
  title?: string
}

type BlockReference = Extract<ReaderInline, { type: 'reference' }>

export class DocumentBuilder {
  readonly document: ReaderDocument
  readonly #stack: { section: ReaderSection; level: number }[] = []
  readonly #parents = new WeakMap<ReaderSection, { parent?: ReaderSection; level: number }>()
  readonly #blocks: { block: ReaderBlock; section: ReaderSection }[] = []
  readonly #owners = new WeakMap<ReaderBlock, ReaderSection>()
  readonly #sections: ReaderSection[] = []
  readonly #references: BlockReference[] = []
  readonly #targets = new Map<string, Target>()
  readonly #afterReferences: (() => void)[] = []
  readonly #warnings = new Set<string>()
  #limited = false

  constructor(format: ReaderFormat) {
    this.document = {
      format,
      sections: [],
      references: Object.create(null),
      macros: {},
      assets: Object.create(null),
      warnings: [],
    }
  }

  get full() {
    return this.#limited
  }

  get current() {
    return this.#stack.at(-1)?.section
  }

  warn(warning: string) {
    if (this.#warnings.size < MAX_WARNINGS) this.#warnings.add(warning)
    else if (!this.#warnings.has(warning)) this.#warnings.add('Additional reader warnings omitted.')
  }

  section(
    level: number,
    kind: ReaderSectionKind,
    title: string,
    options: { number?: string; label?: string; page?: number } = {},
  ) {
    if (this.full) return
    if (this.#sections.length >= MAX_READER_SECTIONS) {
      this.#limited = true
      this.warn('Reader section limit reached (5,000).')
      return
    }
    while ((this.#stack.at(-1)?.level ?? -Infinity) >= level) this.#stack.pop()
    const section: ReaderSection = {
      id: `section-${this.#sections.length + 1}`,
      kind,
      title,
      number: options.number,
      label: options.label,
      pageFrom: options.page,
      pageTo: options.page,
      blocks: [],
      children: [],
      words: 0,
      minutes: { original: 0, explained: 0, crash: 0 },
    }
    const parent = this.current
    const siblings = parent?.children ?? this.document.sections
    siblings.push(section)
    this.#parents.set(section, { parent, level })
    this.#sections.push(section)
    this.#stack.push({ section, level })
    return section
  }

  resume(section: ReaderSection) {
    if (this.#stack.some((entry) => entry.section === section)) return
    const path: { section: ReaderSection; level: number }[] = []
    let current: ReaderSection | undefined = section
    while (current) {
      const entry = this.#parents.get(current)
      if (!entry) return
      path.push({ section: current, level: entry.level })
      current = entry.parent
    }
    this.#stack.splice(0, this.#stack.length, ...path.reverse())
  }

  page(page: number) {
    const section = this.current
    if (section) {
      section.pageFrom ??= page
      section.pageTo = Math.max(section.pageTo ?? page, page)
    }
  }

  add<B extends BlockContent>(
    content: B,
    parent?: ReaderBlock[],
    page?: number,
  ): (B & { id: string; page?: number }) | undefined {
    if (this.full) return
    if (this.#blocks.length >= MAX_READER_BLOCKS) {
      this.#limited = true
      this.warn('Reader block limit reached (200,000).')
      return
    }
    const section = this.current ?? this.section(0, 'other', this.document.title ?? 'Document', { page })
    if (!section) return
    const block = { ...content, id: `block-${this.#blocks.length + 1}`, ...(page === undefined ? {} : { page }) }
    const blocks = parent ?? section.blocks
    blocks.push(block)
    this.#blocks.push({ block, section })
    this.#owners.set(block, section)
    if (page !== undefined) this.page(page)
    return block
  }

  target(block: ReaderBlock, keys: (string | undefined)[], meta: Omit<Target, 'location'> = {}, row?: number) {
    const section = this.#owners.get(block)
    if (!section) return
    const location = { sectionId: section.id, blockId: block.id, ...(row === undefined ? {} : { row }) }
    for (const key of keys) {
      if (!key || this.#targets.has(key)) continue
      this.#targets.set(key, { location, ...meta })
      this.document.references[key] = location
    }
  }

  reference(style: ReferenceStyle, key: string, text = key, content?: ReaderInline[]): BlockReference {
    const reference: BlockReference = { type: 'reference', style, key, text, ...(content ? { content } : {}) }
    this.#references.push(reference)
    return reference
  }

  afterReferences(resolve: () => void) {
    this.#afterReferences.push(resolve)
  }

  finish(): ReaderDocument {
    for (const reference of this.#references) {
      const key = reference.style === 'cite' ? `cite:${reference.key}` : reference.key
      const target = this.#targets.get(key)
      if (!target) {
        this.warn(`Unresolved ${reference.style} reference: ${reference.key.slice(0, 140)}`)
        continue
      }
      reference.target = target.location
      const value = target.number ?? target.title ?? reference.key
      switch (reference.style) {
        case 'cite':
          reference.text = `[${value}]`
          break
        case 'eqref':
          reference.text = `(${value})`
          break
        case 'cref':
        case 'autoref':
          reference.text = target.name && target.number ? `${target.name} ${value}` : value
          break
        case 'link':
          break
        default:
          reference.text = value
      }
    }
    for (const resolve of this.#afterReferences) resolve()
    for (const { block, section } of this.#blocks) {
      section.words += blockWords(block)
      section.minutes.original += blockDisplays(block) * 0.5
    }
    // A parent's physical PDF page range includes its descendant sections.
    for (let i = this.#sections.length - 1; i >= 0; i--) {
      const section = this.#sections[i]
      for (const child of section.children) {
        if (child.pageFrom !== undefined)
          section.pageFrom = Math.min(section.pageFrom ?? child.pageFrom, child.pageFrom)
        if (child.pageTo !== undefined) section.pageTo = Math.max(section.pageTo ?? child.pageTo, child.pageTo)
      }
      const original = section.minutes.original + section.words / 200
      section.minutes = {
        original,
        explained: original * EXPLAINED_TIME_FACTOR,
        crash: original * CRASH_TIME_FACTOR,
      }
    }
    this.document.warnings = [...this.#warnings]
    return this.document
  }
}
