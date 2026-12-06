import { EPUB_MARKUP_CHARS, MATHML_NAMESPACE, XHTML_NAMESPACE, escapeXml } from './epub-markup'
import type { EpubChild, EpubMarkup, EpubNode, ReadEpubMarkup } from './epub-markup'

const MAX_TOKENS = 240
const MAX_DEPTH = 90
const MAX_NODES = 800_000
const voidTags = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])
const rawTags = new Set(['script', 'style', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes'])

interface Frame {
  name: string
  open: string
  close: string
}
type MarkupKind = 'xml' | 'html'
type Warn = (message: string) => void

function declarationEnd(source: string, start: number) {
  let quote: string | undefined
  let brackets = 0
  for (let i = start; i < source.length; i++) {
    const char = source[i]
    if (quote) {
      if (char === quote) quote = undefined
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '[') brackets++
    else if (char === ']') brackets = Math.max(0, brackets - 1)
    else if (char === '>' && !brackets) return i + 1
  }
  return source.length
}

function rawTextEnd(source: string, name: string, start: number): number | undefined {
  const delimiters = new RegExp('</' + name.replace(/[.]/g, '\\.') + '\\s*>|<!\\[CDATA\\[|<!--', 'ig')
  delimiters.lastIndex = start
  for (let token = delimiters.exec(source); token; token = delimiters.exec(source)) {
    if (token[0].startsWith('</')) return delimiters.lastIndex
    const closing = token[0] === '<!--' ? '-->' : ']]>'
    const end = source.indexOf(closing, delimiters.lastIndex)
    if (end < 0) return
    delimiters.lastIndex = end + closing.length
  }
}

/** Partition XHTML between lexical tokens and reopen its ancestors for each inert DOM pass. */
function* markupSlices(kind: MarkupKind, source: string, marker: string, warn: Warn): Generator<string> {
  const stack: Frame[] = []
  const tokens = /<(\/?)([A-Za-z_][\w.:-]*)(?=[\s/>])(?:[^'"<>]|"[^"]*"|'[^']*')*>/y
  let pieces: string[] = []
  let length = 0,
    closing = 0,
    count = 0,
    id = 0
  let changed = false
  let ignored = 0

  function add(text: string) {
    pieces.push(text)
    length += text.length
    count++
    changed = true
  }

  function flush() {
    if (!changed) return
    const result =
      pieces.join('') +
      [...stack]
        .reverse()
        .map((frame) => frame.close)
        .join('')
    // A synthetic pre opener must not discard a continuation's initial newline.
    pieces = stack.map((frame) => frame.open + (frame.name === 'pre' ? '<!---->' : ''))
    length = pieces.reduce((sum, piece) => sum + piece.length, 0)
    count = stack.length
    changed = false
    return result
  }

  function* text(raw: string) {
    for (let start = 0; start < raw.length;) {
      const space = EPUB_MARKUP_CHARS - length - closing
      if (space < 96 || count >= MAX_TOKENS) {
        const result = flush()
        if (result) yield result
        continue
      }
      let end = Math.min(raw.length, start + space)
      if (end < raw.length) {
        // Keep any entity at the boundary intact when the next slice is opened.
        const amp = raw.lastIndexOf('&', end - 1)
        if (amp > start && end - amp < 64 && /^&[#\da-z]*$/i.test(raw.slice(amp, end))) end = amp
        const high = raw.charCodeAt(end - 1)
        if (high >= 0xd800 && high <= 0xdbff) end--
      }
      if (end > start) add(raw.slice(start, end))
      start = end
    }
  }

  for (let offset = 0; offset < source.length;) {
    if (source[offset] !== '<') {
      const next = source.indexOf('<', offset)
      const end = next === -1 ? source.length : next
      if (!ignored && (kind === 'html' || stack.length)) yield* text(source.slice(offset, end))
      offset = end
      continue
    }

    if (source.startsWith('<!--', offset) || source.startsWith('<?', offset)) {
      const terminator = source.startsWith('<!--', offset) ? '-->' : '?>'
      const end = source.indexOf(terminator, offset + 2)
      if (end < 0) {
        warn('Unclosed EPUB markup comment or processing instruction.')
        break
      }
      offset = end + terminator.length
      continue
    }
    if (source.startsWith('<![CDATA[', offset)) {
      const end = source.indexOf(']]>', offset + 9)
      if (end < 0) {
        warn('Unclosed EPUB CDATA section.')
        break
      }
      if (!ignored && (kind === 'html' || stack.length)) yield* text(escapeXml(source.slice(offset + 9, end)))
      offset = end + 3
      continue
    }
    if (source.startsWith('<!', offset)) {
      offset = declarationEnd(source, offset + 2)
      continue
    }

    tokens.lastIndex = offset
    const token = tokens.exec(source)
    if (!token) {
      if (!ignored) yield* text('&lt;')
      warn('Malformed tag in EPUB markup.')
      offset++
      continue
    }
    offset = tokens.lastIndex
    const name = kind === 'html' ? token[2].toLowerCase() : token[2]
    const local = name.split(':').at(-1)!
    const close = token[1] === '/'
    const htmlVoid = kind === 'html' && voidTags.has(local)
    const single = /\/\s*>$/.test(token[0]) || htmlVoid
    if (kind === 'html' && !close && !single && rawTags.has(local)) {
      const end = rawTextEnd(source, name, offset)
      if (end === undefined) {
        warn('Unclosed raw-text element in EPUB markup.')
        break
      }
      offset = end
      continue
    }
    if (ignored) {
      if (close) ignored--
      else if (!single) ignored++
      continue
    }
    if (close) {
      let index = stack.length - 1
      while (index >= 0 && stack[index].name !== name) index--
      if (index < 0) {
        warn('Unmatched closing tag in EPUB markup.')
        continue
      }
      if (index !== stack.length - 1) warn('Unclosed element in EPUB markup.')
      while (stack.length > index) {
        const frame = stack.pop()!
        closing -= frame.close.length
        add(frame.close)
      }
      continue
    }

    const end = '</' + token[2] + '>'
    const inherited = stack.reduce((sum, frame) => sum + frame.open.length + frame.close.length + 8, 0)
    let opener = token[0].replace(/\/?\s*>$/, '') + ' ' + marker + '="' + ++id + '"'
    const opening = single && (kind === 'xml' || htmlVoid) ? '/>' : '>'
    opener += opening
    if (opener.length > EPUB_MARKUP_CHARS / 3) {
      warn('Oversized EPUB tag attributes were omitted.')
      opener = '<' + token[2] + ' ' + marker + '="' + id + '"' + opening
    }
    const paired = !single || (kind === 'html' && !htmlVoid)
    if (stack.length >= MAX_DEPTH || inherited + opener.length + end.length > EPUB_MARKUP_CHARS * 0.75) {
      warn('EPUB markup nesting or tag size limit reached.')
      ignored = single ? 0 : 1
      continue
    }
    const needed = opener.length + (paired ? end.length : 0)
    if (length + closing + needed > EPUB_MARKUP_CHARS || count >= MAX_TOKENS) {
      const result = flush()
      if (result) yield result
    }

    add(opener)
    if (!single) {
      stack.push({ name, open: opener, close: end })
      closing += end.length
    } else if (paired) add(end)
  }
  if (stack.length) warn('Unclosed element in EPUB markup.')
  const result = flush()
  if (result) yield result
}

function xmlText(node: EpubChild): string {
  return typeof node === 'string' ? node : node.children.map(xmlText).join('')
}

function serializeMath(node: EpubChild, parentNamespace?: string): string {
  if (typeof node === 'string') return escapeXml(node)
  const namespace = node.mathNamespace ? MATHML_NAMESPACE : XHTML_NAMESPACE
  const { xmlns: _originalNamespace, ...attributes } = node.attrs
  if (namespace !== parentNamespace) attributes.xmlns = namespace
  if (Object.keys(attributes).some((key) => key.startsWith('xlink:'))) {
    attributes['xmlns:xlink'] = 'http://www.w3.org/1999/xlink'
  }
  const attrs = Object.entries(attributes).map(([key, value]) => ' ' + key + '="' + escapeXml(value) + '"')
  return (
    '<' +
    node.tag +
    attrs.join('') +
    '>' +
    node.children.map((child) => serializeMath(child, namespace)).join('') +
    '</' +
    node.tag +
    '>'
  )
}

function keepMath(node: EpubNode) {
  if (node.tag === 'math' && node.mathNamespace) {
    node.mathml = serializeMath(node)
    node.mathText = xmlText(node).replace(/\s+/g, ' ').trim()
    node.children = []
  } else {
    for (const child of node.children) if (typeof child !== 'string') keepMath(child)
  }
}

export async function readEpubEntry(
  kind: MarkupKind,
  source: string,
  dom: ReadEpubMarkup,
  warn: Warn,
): Promise<EpubMarkup> {
  // Normalize literal line endings before a boundary can split a CRLF pair.
  source = source.replace(/\r\n?/g, '\n')
  // Never accept a stitching key that originated in the imported book.
  let marker = 'data-lemma-epub-slice'
  const seen = new Set<string>()
  for (const match of source.matchAll(/data-lemma-epub-slice(?:-\d+)?/gi)) seen.add(match[0].toLowerCase())
  for (let i = 1; seen.has(marker); i++) marker = 'data-lemma-epub-slice-' + i
  if (kind === 'xml' && /<!DOCTYPE|<!ENTITY/i.test(source)) return { truncated: false }
  let root: EpubNode | undefined
  let truncated = false
  const nodes = new Map<string, EpubNode>()
  let total = 0
  for (const slice of markupSlices(kind, source, marker, warn)) {
    const part = await dom(kind, slice, marker)
    truncated ||= part.truncated
    if (!part.root) {
      warn('Could not parse an EPUB markup slice.')
      continue
    }
    if (!root) root = { ...part.root, children: [] }
    else if (kind === 'html' && !root.sliceId && part.root.sliceId) {
      // The DOM can synthesize a body before its actual opening tag reaches a slice.
      root.attrs = part.root.attrs
      root.sourceId = part.root.sourceId
      root.sliceId = part.root.sliceId
    }
    append(root, part.root.children)
    if (total >= MAX_NODES) {
      truncated = true
      break
    }
  }
  if (root) {
    delete root.sliceId
    if (kind === 'html') keepMath(root)
  }
  return { root, truncated }

  function append(parent: EpubNode, items: EpubChild[]) {
    for (const item of items) {
      if (total >= MAX_NODES) return
      if (typeof item === 'string') {
        const last = parent.children.at(-1)
        if (typeof last === 'string') parent.children[parent.children.length - 1] = last + item
        else {
          parent.children.push(item)
          total++
        }
        continue
      }
      let node = item.sliceId ? nodes.get(item.sliceId) : undefined
      if (!node) {
        node = { ...item, children: [] }
        delete node.sliceId
        if (item.sliceId) nodes.set(item.sliceId, node)
        parent.children.push(node)
        total++
      }
      append(node, item.children)
    }
  }
}
