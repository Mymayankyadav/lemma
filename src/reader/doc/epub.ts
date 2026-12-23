import { decodeSource } from './archive'
import { readEpubEntry } from './epub-slices'
import { DocumentBuilder, plainText, textInline } from './document'
import type { EpubChild, EpubNode, ReadEpubMarkup } from './epub-markup'
import { headingKind, headingNumber } from './headings'
import { archivePath, imageType, safeLink } from './paths'
import type { ReaderBlock, ReaderInline, ReaderSection } from './types'

interface EpubItem {
  path: string
  mediaType?: string
  properties: string[]
}
interface NavGroup {
  title: string
  depth: number
  path?: string
}

interface NavEntry {
  path: string
  fragment?: string
  title: string
  depth: number
  groups: NavGroup[]
}

const elements = (node: EpubNode) => node.children.filter((child): child is EpubNode => typeof child !== 'string')

function* descendants(node: EpubNode): Generator<EpubNode> {
  yield node
  for (const child of elements(node)) yield* descendants(child)
}
function first(node: EpubNode, predicate: (child: EpubNode) => boolean) {
  for (const child of descendants(node)) if (predicate(child)) return child
}

function rawText(node: EpubChild): string {
  if (typeof node === 'string') return node
  if (node.tag === 'br') return '\n'
  return node.children.map(rawText).join('')
}
const cleanText = (node: EpubNode) => rawText(node).replace(/\s+/g, ' ').trim()
const hasInlineContent = (child: EpubChild): boolean =>
  typeof child === 'string'
    ? Boolean(child.trim())
    : Boolean(child.mathml || child.children.some(hasInlineContent))
const fileTitle = (path: string) => (path.split('/').at(-1) ?? path).replace(/\.[^.]+$/, '')
const elementId = (node: EpubNode) => node.attrs.id ?? node.sourceId ?? node.attrs['xml:id'] ?? node.attrs.name

function decodeUri(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function localHref(href: string, relativeTo: string) {
  const hash = href.indexOf('#')
  const name = (hash < 0 ? href : href.slice(0, hash)).split('?', 1)[0]
  const path = name ? archivePath(decodeUri(name), relativeTo) : relativeTo
  const fragment = hash < 0 ? undefined : decodeUri(href.slice(hash + 1)) || undefined
  if (path) return { path, fragment }
}

const targetKey = (path: string, fragment?: string) => (fragment === undefined ? path : path + '#' + fragment)
const isToc = (node: EpubNode) =>
  node.tag === 'nav' &&
  ((node.attrs['epub:type'] ?? '').split(/\s+/).includes('toc') || node.attrs.role === 'doc-toc')

function navigation(nav: EpubNode, navPath: string) {
  const entries = new Map<string, NavEntry[]>()
  const list = first(nav, (node) => node.tag === 'ol')
  if (!list) return entries
  function collect(list: EpubNode, depth: number, groups: NavGroup[]) {
    for (const li of elements(list).filter((node) => node.tag === 'li')) {
      const children = elements(li)
      const nestedList = children.find((node) => node.tag === 'ol')
      const label = children.find((node) => ['a', 'span'].includes(node.tag))
      const title = label && cleanText(label)
      const href = label?.attrs.href
      const located = href && localHref(href, navPath)
      let group: NavGroup | undefined = title ? { title, depth } : undefined
      if (located && title) {
        const list = entries.get(located.path) ?? []
        const entry = { ...located, title, depth, groups }
        list.push(entry)
        group = entry
        entries.set(located.path, list)
      }
      if (nestedList) {
        const ancestry = group ? [...groups, group] : groups
        collect(nestedList, title ? depth + 1 : depth, ancestry)
      }
    }
  }
  collect(list, 0, [])
  return entries
}

const containers = new Set(['article', 'aside', 'body', 'div', 'footer', 'header', 'main', 'nav', 'section'])
const blockTags = new Set([
  'blockquote',
  'dl',
  'figure',
  'hr',
  'img',
  'ol',
  'p',
  'pre',
  'table',
  'ul',
  ...containers,
])

const isDisplayMath = (node: EpubChild) =>
  typeof node !== 'string' && Boolean(node.mathml) && node.attrs.display === 'block'

const isWrappedBlock = (node: EpubChild) => typeof node !== 'string' && (node.tag === 'img' || isDisplayMath(node))

/** Keep inline formatting on each side of images and displays promoted to blocks. */
function splitInlineBlocks(node: EpubChild): EpubChild[] {
  if (typeof node === 'string' || node.mathml || blockTags.has(node.tag) || /^h[1-6]$/.test(node.tag))
    return [node]
  const children = node.children.flatMap(splitInlineBlocks)
  if (!children.some(isWrappedBlock)) return [node]
  const result: EpubChild[] = []
  let inline: EpubChild[] = []
  const attrs = { ...node.attrs }
  let sourceId = node.sourceId
  const clearId = () => {
    delete attrs.id
    delete attrs['xml:id']
    delete attrs.name
    sourceId = undefined
  }
  const flush = () => {
    if (!inline.length) return
    result.push({ ...node, attrs: { ...attrs }, sourceId, children: inline })
    clearId()
    inline = []
  }
  for (const child of children) {
    if (typeof child !== 'string' && isWrappedBlock(child)) {
      flush()
      const id = elementId(node)
      if (id && !result.length) {
        result.push({ ...child, anchorAliases: [...(child.anchorAliases ?? []), id] })
        clearId()
      } else result.push(child)
    } else inline.push(child)
  }
  flush()
  return result
}

function figureContent(children: EpubChild[], image?: EpubNode, caption?: EpubNode): EpubChild[] {
  return children.flatMap((child): EpubChild[] => {
    if (typeof child === 'string') return [child]
    if (child === image || child === caption) return []
    return [{ ...child, children: figureContent(child.children, image, caption) }]
  })
}

function pathTo(node: EpubNode, target: EpubNode): EpubNode[] | undefined {
  if (node === target) return [node]
  for (const child of elements(node)) {
    const path = pathTo(child, target)
    if (path) return [node, ...path]
  }
}

class EpubChapter {
  readonly #navById = new Map<string, NavEntry>()
  #chapterStart?: ReaderBlock
  #pendingHeading?: {
    block: Extract<ReaderBlock, { type: 'heading' }>
    section: ReaderSection
    title: string
    fragment?: string
  }
  #rootDepth = 0
  #footnotes = 0

  constructor(
    readonly builder: DocumentBuilder,
    readonly path: string,
    readonly files: ReadonlyMap<string, Uint8Array>,
    readonly manifest: ReadonlyMap<string, EpubItem>,
    readonly toc: NavEntry[],
    readonly groups: Map<NavGroup, ReaderSection>,
  ) {
    for (const entry of toc)
      if (entry.fragment && !this.#navById.has(entry.fragment)) this.#navById.set(entry.fragment, entry)
  }

  read(root: EpubNode) {
    const bodyId = elementId(root)
    const bodyEntry = bodyId ? this.#navById.get(bodyId) : undefined
    const entry = bodyEntry ?? this.toc.find((item) => !item.fragment)
    if (entry) this.openNav(entry)
    this.sequence(root.children)
    if (!this.#chapterStart && !this.builder.full) this.fallback()
    this.anchor(this.#chapterStart, bodyId)
    for (const entry of this.#navById.values()) {
      if (this.builder.full) break
      this.builder.warn(
        'EPUB navigation target is missing: ' + targetKey(entry.path, entry.fragment).slice(0, 140),
      )
    }
  }

  fallback() {
    if (this.#chapterStart || this.builder.full) return
    this.heading(0, fileTitle(this.path), textInline(fileTitle(this.path)))
  }

  heading(
    depth: number,
    text: string,
    content: ReaderInline[],
    fragment?: string,
    parent?: ReaderBlock[],
    kind = headingKind(depth),
  ) {
    const { title, number } = headingNumber(text)
    if (!parent) this.builder.section(depth, kind, title, { number, label: fragment })
    const block = this.builder.add({ type: 'heading', level: depth + 1, content }, parent)
    if (!block) return
    if (!this.#chapterStart) {
      this.#chapterStart = block
      this.builder.target(block, [this.path], { title, number, name: 'Section' })
    }
    this.builder.target(block, [fragment && targetKey(this.path, fragment), number && '§' + number], {
      title,
      number,
      name: 'Section',
    })
    return block
  }

  openNav(entry: NavEntry) {
    for (const group of entry.groups) {
      const previous = this.groups.get(group)
      if (previous) this.builder.resume(previous)
      else if (!group.path) {
        const { title, number } = headingNumber(group.title)
        const section = this.builder.section(group.depth, group.depth === 0 ? 'part' : 'other', title, { number })
        if (!section) return
        this.groups.set(group, section)
        this.builder.add({ type: 'heading', level: group.depth + 1, content: textInline(group.title) })
      }
    }
    if (!this.#chapterStart) this.#rootDepth = entry.depth
    const kind = headingKind(entry.depth - entry.groups.filter((group) => !group.path).length)
    const block = this.heading(entry.depth, entry.title, textInline(entry.title), entry.fragment, undefined, kind)
    const section = this.builder.current
    if (block && section) {
      this.groups.set(entry, section)
      this.#pendingHeading = { block, section, title: entry.title, fragment: entry.fragment }
    }
    if (entry.fragment) this.#navById.delete(entry.fragment)
  }

  anchor(block: ReaderBlock | undefined, id: string | undefined) {
    if (block && id) this.builder.target(block, [targetKey(this.path, id)])
  }

  inlines(children: EpubChild[], literal = false): ReaderInline[] {
    const out: ReaderInline[] = []
    for (const child of children) {
      if (typeof child === 'string') {
        out.push(...textInline(literal ? child : child.replace(/\s+/g, ' ')))
        continue
      }
      if (child.mathml) {
        out.push({
          type: 'mathml',
          mathml: child.mathml,
          text: child.mathText,
          ...(isDisplayMath(child) ? { display: true } : {}),
        })
        continue
      }
      switch (child.tag) {
        case 'em':
        case 'i':
        case 'strong':
        case 'b':
          out.push({
            type: ['em', 'i'].includes(child.tag) ? 'emphasis' : 'strong',
            content: this.inlines(child.children),
          })
          break
        case 'code':
          out.push({ type: 'code', text: rawText(child) })
          break
        case 'a': {
          const content = this.inlines(child.children)
          const href = safeLink(child.attrs.href ?? '')
          const target = href && localHref(href, this.path)
          if (target && this.files.has(target.path)) {
            out.push(
              this.builder.reference('link', targetKey(target.path, target.fragment), plainText(content), content),
            )
          } else if (href) out.push({ type: 'link', href, content })
          else for (const inline of content) out.push(inline)
          break
        }
        case 'img':
          out.push(...textInline(child.attrs.alt ?? ''))
          break
        case 'br':
          out.push(...textInline(' '))
          break
        default:
          for (const inline of this.inlines(child.children, literal)) out.push(inline)
      }
    }
    return out
  }

  sequence(children: EpubChild[], parent?: ReaderBlock[], attachedId?: string): ReaderBlock | undefined {
    let pending: EpubChild[] = []
    let firstBlock: ReaderBlock | undefined
    const anchors = new Set<string>()
    if (attachedId) anchors.add(attachedId)
    const remember = (block: ReaderBlock | undefined) => {
      if (!block) return
      firstBlock ??= block
      for (const id of anchors) this.anchor(block, id)
      anchors.clear()
    }
    const flush = () => {
      for (const child of pending) {
        if (typeof child === 'string') continue
        for (const node of descendants(child)) {
          const id = elementId(node)
          if (id) anchors.add(id)
        }
      }
      if (!pending.some(hasInlineContent)) {
        pending = []
        return
      }
      if (!parent) this.fallback()
      this.#pendingHeading = undefined
      const block = this.builder.add({ type: 'paragraph', content: this.inlines(pending) }, parent)
      remember(block)
      pending = []
    }
    for (const child of children.flatMap(splitInlineBlocks)) {
      if (this.builder.full) break
      if (typeof child === 'string') {
        pending.push(child)
        continue
      }
      const heading = /^h([1-6])$/.exec(child.tag)
      const childId = elementId(child)
      const display = isDisplayMath(child)
      const aliases = [...(child.anchorAliases ?? [])]
      if (heading) {
        for (const element of descendants(child)) {
          const id = elementId(element)
          if (id && id !== childId) aliases.push(id)
        }
      }
      const entry =
        (childId ? this.#navById.get(childId) : undefined) ??
        aliases.map((id) => this.#navById.get(id)).find((item) => item !== undefined)
      if (!heading && !entry && !display && !blockTags.has(child.tag)) {
        pending.push(child)
        continue
      }
      flush()
      if (entry && !parent) this.openNav(entry)
      if (heading) {
        const content = this.inlines(child.children)
        const title = plainText(content).trim() || cleanText(child)
        const depth = Number(heading[1]) - 1
        const preceding = this.#pendingHeading
        this.#pendingHeading = undefined
        const matchesNav = preceding && (entry || preceding.fragment || depth === 0 || title === preceding.title)
        const at = this.#chapterStart ? this.#rootDepth + Math.max(this.toc.length ? 1 : 0, depth) : 0
        const block = matchesNav ? preceding.block : this.heading(at, title, content, childId, parent)
        if (matchesNav && content.length) {
          preceding.block.content = content
          const { number } = headingNumber(title)
          if (number && !preceding.section.number) {
            preceding.section.number = number
            this.builder.target(preceding.block, ['§' + number], {
              number,
              name: 'Section',
              title: preceding.section.title,
            })
          }
        }
        this.anchor(block, childId)
        for (const alias of aliases) {
          this.anchor(block, alias)
          if (block && !parent) this.#navById.delete(alias)
        }
        remember(block)
      } else if (display && child.mathml) {
        if (!parent) this.fallback()
        const block = this.builder.add({ type: 'equation', mathml: child.mathml }, parent)
        this.anchor(block, childId)
        for (const alias of aliases) this.anchor(block, alias)
        remember(block)
      } else if (containers.has(child.tag) && !this.isFootnote(child)) {
        remember(this.sequence(child.children, parent, childId))
      } else if (blockTags.has(child.tag)) {
        const block = this.block(child, parent)
        for (const alias of aliases) this.anchor(block, alias)
        remember(block)
      } else {
        pending.push(child)
      }
    }
    flush()
    for (const id of anchors) this.anchor(firstBlock, id)
    return firstBlock
  }

  isFootnote(node: EpubNode) {
    return (node.attrs['epub:type'] ?? '').split(/\s+/).includes('footnote') || node.attrs.role === 'doc-footnote'
  }

  block(node: EpubNode, parent?: ReaderBlock[]): ReaderBlock | undefined {
    if (this.#pendingHeading && node.tag === 'p' && !this.isFootnote(node) && !node.children.some(hasInlineContent))
      return this.sequence(node.children, parent, elementId(node))
    if (!parent) this.fallback()
    this.#pendingHeading = undefined
    const id = elementId(node)
    let block: ReaderBlock | undefined
    if (this.isFootnote(node)) {
      const blocks: ReaderBlock[] = []
      block = this.builder.add({ type: 'footnote', number: String(++this.#footnotes), blocks }, parent)
      if (block) this.sequence(node.children, blocks)
    } else {
      switch (node.tag) {
        case 'p':
          block = this.sequence(node.children, parent, id)
          break
        case 'blockquote': {
          const blocks: ReaderBlock[] = []
          block = this.builder.add({ type: 'quote', blocks }, parent)
          if (block) this.sequence(node.children, blocks)
          break
        }
        case 'ol':
        case 'ul':
        case 'dl': {
          const items: ReaderBlock[][] = []
          const start = Number.parseInt(node.attrs.start, 10)
          block = this.builder.add(
            { type: 'list', ordered: node.tag === 'ol', start: Number.isFinite(start) ? start : undefined, items },
            parent,
          )
          if (!block) break
          const entries = elements(node).flatMap((child) =>
            node.tag === 'dl' && child.tag === 'div' ? elements(child) : [child],
          )
          for (const item of entries.filter((child) => ['li', 'dt', 'dd'].includes(child.tag))) {
            if (this.builder.full) break
            const blocks: ReaderBlock[] = []
            items.push(blocks)
            if (this.isFootnote(item)) this.block(item, blocks)
            else this.sequence(item.children, blocks, elementId(item))
          }
          break
        }
        case 'pre':
          block = this.builder.add({ type: 'code', text: rawText(node) }, parent)
          break
        case 'img':
        case 'figure': {
          const image = first(node, (child) => child.tag === 'img')
          const caption = first(node, (child) => child.tag === 'figcaption')
          const target = image?.attrs.src ? localHref(image.attrs.src, this.path) : undefined
          const path = target?.path
          const bytes = path ? this.files.get(path) : undefined
          if (path && bytes)
            this.builder.document.assets[path] ??= {
              bytes: bytes.slice(),
              mediaType: this.manifest.get(path)?.mediaType ?? imageType(path),
            }
          else if (image?.attrs.src)
            this.builder.warn('EPUB image is unavailable: ' + image.attrs.src.slice(0, 120))
          const content = caption ? this.inlines(caption.children) : []
          const number = /^(?:fig(?:ure)?\.?)\s+(\d+(?:\.\d+)*)/i.exec(plainText(content).trim())?.[1]
          const blocks: ReaderBlock[] | undefined = node.tag === 'figure' ? [] : undefined
          block = this.builder.add(
            {
              type: 'figure',
              blocks,
              image: bytes && path ? path : undefined,
              alt: image?.attrs.alt,
              caption: content,
              number,
            },
            parent,
          )
          if (block && number)
            this.builder.target(block, ['Fig. ' + number, 'Figure ' + number], { number, name: 'Figure' })
          if (image) this.anchor(block, elementId(image))
          if (block && blocks) this.sequence(figureContent(node.children, image, caption), blocks)
          if (image) for (const wrapper of pathTo(node, image) ?? []) this.anchor(block, elementId(wrapper))
          if (caption) this.anchor(block, elementId(caption))
          break
        }
        case 'table': {
          const children = elements(node)
          const caption = children.find((item) => item.tag === 'caption')
          const tableRows = [...descendants(node)].filter((item) => item.tag === 'tr')
          const rows = tableRows.map((row) =>
            elements(row)
              .filter((cell) => cell.tag === 'td' || cell.tag === 'th')
              .map((cell) => this.inlines(cell.children)),
          )
          const head = children.find((item) => item.tag === 'thead')
          const headerRows = head ? elements(head).filter((item) => item.tag === 'tr').length : undefined
          block = this.builder.add(
            { type: 'table', rows, headerRows, ...(caption ? { caption: this.inlines(caption.children) } : {}) },
            parent,
          )
          for (const cell of descendants(node)) this.anchor(block, elementId(cell))
          break
        }
      }
    }
    this.anchor(block, id)
    return block
  }
}

export async function buildEpub(
  files: ReadonlyMap<string, Uint8Array>,
  builder: DocumentBuilder,
  dom: ReadEpubMarkup,
) {
  const read = async (path: string, kind: 'xml' | 'html') => {
    const content = files.get(path)
    if (!content) {
      builder.warn('Missing EPUB member: ' + path.slice(0, 120))
      return
    }
    const warn = (message: string) => builder.warn(message)
    const result = await readEpubEntry(kind, decodeSource(content, warn, path, true), dom, warn)
    if (result.truncated) builder.warn('EPUB markup complexity limit reached: ' + path.slice(0, 120))
    if (!result.root) builder.warn('Invalid EPUB markup: ' + path.slice(0, 120))
    return result.root
  }

  const container = await read('META-INF/container.xml', 'xml')
  if (!container) return
  const rootfiles = [...descendants(container)].filter((node) => node.tag === 'rootfile')
  const rootfile =
    rootfiles.find((node) => node.attrs['media-type'] === 'application/oebps-package+xml') ?? rootfiles[0]
  const opfPath = rootfile && archivePath(decodeUri(rootfile.attrs['full-path'] ?? ''))
  if (!opfPath) {
    builder.warn('The EPUB package path is missing or invalid.')
    return
  }
  const opf = await read(opfPath, 'xml')
  if (!opf) return
  const metadata = first(opf, (node) => node.tag === 'metadata')
  const title = metadata && first(metadata, (node) => node.tag === 'title')
  if (title) builder.document.title = cleanText(title)
  const manifest = new Map<string, EpubItem>()
  const assets = new Map<string, EpubItem>()
  const items = first(opf, (node) => node.tag === 'manifest')
  for (const item of items ? elements(items) : []) {
    if (item.tag !== 'item') continue
    const path = item.attrs.href && localHref(item.attrs.href, opfPath)?.path
    const id = item.attrs.id
    if (!path || !id || manifest.has(id)) continue
    const entry = {
      path,
      mediaType: item.attrs['media-type'],
      properties: (item.attrs.properties ?? '').split(/\s+/),
    }
    manifest.set(id, entry)
    assets.set(path, entry)
  }

  const navItem = [...manifest.values()].find((item) => item.properties.includes('nav'))
  const nav = navItem && (await read(navItem.path, 'html'))
  const toc = nav && first(nav, isToc)
  const entries = toc && navItem ? navigation(toc, navItem.path) : new Map<string, NavEntry[]>()
  if (navItem && !toc) builder.warn('The EPUB navigation document has no table of contents.')
  const spine = first(opf, (node) => node.tag === 'spine')
  if (!spine) {
    builder.warn('The EPUB spine is missing.')
    return
  }
  const groups = new Map<NavGroup, ReaderSection>()
  for (const ref of elements(spine)) {
    if (builder.full) break
    if (ref.tag !== 'itemref') continue
    const item = manifest.get(ref.attrs.idref)
    if (!item) {
      builder.warn('The EPUB spine names a missing manifest entry: ' + (ref.attrs.idref ?? '').slice(0, 100))
      continue
    }
    if (!['application/xhtml+xml', 'text/html'].includes(item.mediaType ?? '')) {
      builder.warn('Unsupported EPUB spine media type: ' + (item.mediaType ?? '(missing)').slice(0, 100))
      continue
    }
    const chapter = await read(item.path, 'html')
    if (chapter)
      new EpubChapter(builder, item.path, files, assets, entries.get(item.path) ?? [], groups).read(chapter)
  }
}
