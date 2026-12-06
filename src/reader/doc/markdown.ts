import { Marked } from 'marked'
import type { Token, Tokens, TokenizerAndRendererExtension } from 'marked'
import { DocumentBuilder, plainText, textInline } from './document'
import { headingKind, headingNumber } from './headings'
import { safeLink } from './paths'
import type { ReaderBlock, ReaderInline } from './types'

type MathToken = Tokens.Generic & { type: 'readerMath' | 'readerDisplay'; tex: string }
type NoteToken = Tokens.Generic & { type: 'readerNote' | 'readerNoteRef'; key: string; tokens?: Token[] }

function math(src: string, delimiter: '$' | '$$', lineOnly: boolean): { tex: string; raw: string } | undefined {
  if (!src.startsWith(delimiter)) return
  for (let end = delimiter.length; end < src.length; end++) {
    if (src[end] === '\\') {
      end++
      continue
    }
    if (lineOnly && src[end] === '\n') return
    if (src.startsWith(delimiter, end)) {
      const tex = src.slice(delimiter.length, end).trim()
      return tex ? { tex, raw: src.slice(0, end + delimiter.length) } : undefined
    }
  }
}

const mathExtensions: TokenizerAndRendererExtension[] = [
  {
    name: 'readerDisplay',
    level: 'block',
    start(src) {
      return /(?:^|\n) {0,3}\$\$/.exec(src)?.index
    },
    tokenizer(src) {
      const prefix = /^ {0,3}(?=\$\$)/.exec(src)?.[0]
      if (prefix === undefined) return
      const result = math(src.slice(prefix.length), '$$', false)
      if (result && /^[ \t]*(?:\n|$)/.test(src.slice(prefix.length + result.raw.length))) {
        return { type: 'readerDisplay', tex: result.tex, raw: prefix + result.raw }
      }
    },
  },
  {
    name: 'readerMath',
    level: 'inline',
    start(src) {
      return src.indexOf('$')
    },
    tokenizer(src) {
      const display = src.startsWith('$$')
      const result = math(src, display ? '$$' : '$', !display)
      if (result) return { type: display ? 'readerDisplay' : 'readerMath', ...result }
    },
  },
  {
    name: 'readerNote',
    level: 'block',
    start(src) {
      return /(?:^|\n) {0,3}\[\^[^\]\s]+\]:/.exec(src)?.index
    },
    tokenizer(src) {
      const match = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n {2,}[^\n]*)*)(?:\n|$)/.exec(src)
      if (match)
        return {
          type: 'readerNote',
          raw: match[0],
          key: match[1],
          tokens: this.lexer.blockTokens(match[2].replace(/\n {2,4}/g, '\n')),
        }
    },
  },
  {
    name: 'readerNoteRef',
    level: 'inline',
    start(src) {
      return src.indexOf('[^')
    },
    tokenizer(src) {
      const match = /^\[\^([^\]\s]+)\]/.exec(src)
      if (match) return { type: 'readerNoteRef', raw: match[0], key: match[1] }
    },
  },
]

const markdown = new Marked({ gfm: true })
markdown.use(...mathExtensions.map((extension) => ({ extensions: [extension] })))
markdown.use({
  hooks: {
    emStrongMask(src) {
      // Marked matches emphasis before lexing its contents. Keep its offsets while masking TeX.
      const parts: string[] = []
      let start = 0
      const opens = /\$\$?/g
      for (let opening = opens.exec(src); opening; opening = opens.exec(src)) {
        const delimiter = opening[0] === '$$' ? '$$' : '$'
        const result = math(src.slice(opening.index), delimiter, delimiter === '$')
        if (!result) continue
        const body = result.raw.slice(delimiter.length, -delimiter.length).replace(/[^\n]/g, 'x')
        parts.push(src.slice(start, opening.index), delimiter, body, delimiter)
        start = opens.lastIndex = opening.index + result.raw.length
      }
      return start ? parts.join('') + src.slice(start) : src
    },
  },
})

type DisplayTex = Extract<ReaderInline, { type: 'math' }> & { display: true }
const isDisplayTex = (item: ReaderInline): item is DisplayTex => item.type === 'math' && item.display === true

function* separateDisplays(content: ReaderInline[]): Generator<ReaderInline> {
  for (const item of content) {
    if (item.type !== 'emphasis' && item.type !== 'strong') {
      yield item
      continue
    }
    let run: ReaderInline[] = []
    for (const child of separateDisplays(item.content)) {
      if (isDisplayTex(child)) {
        if (run.length) yield { ...item, content: run }
        yield child
        run = []
      } else run.push(child)
    }
    if (run.length) yield { ...item, content: run }
  }
}

function* splitLinkedImages(tokens: Token[]): Generator<{ tokens: Token[]; image?: Tokens.Image }> {
  let run: Token[] = []
  for (const token of tokens) {
    if (token.type === 'image') {
      if (run.length) yield { tokens: run }
      const image = token as Tokens.Image
      yield { image, tokens: [{ type: 'text', text: image.text, raw: image.text }] }
      run = []
    } else if (token.type === 'em' || token.type === 'strong') {
      const wrapper = token as Tokens.Em | Tokens.Strong
      for (const part of splitLinkedImages(wrapper.tokens)) {
        const wrapped = { ...wrapper, tokens: part.tokens }
        if (part.image) {
          if (run.length) yield { tokens: run }
          yield { image: part.image, tokens: [wrapped] }
          run = []
        } else run.push(wrapped)
      }
    } else run.push(token)
  }
  if (run.length || !tokens.length) yield { tokens: run }
}

export function buildMarkdown(source: string, builder: DocumentBuilder) {
  const slugs = new Set<string>()
  const nextSuffix = new Map<string, number>()
  const notes = new Map<string, string>()
  const noteNumber = (key: string) => {
    if (!notes.has(key)) notes.set(key, String(notes.size + 1))
    return notes.get(key)!
  }

  function linkInline(href: string, content: ReaderInline[]): ReaderInline {
    if (href.startsWith('#') && href.length > 1)
      return builder.reference('link', href, plainText(content), content)
    return { type: 'link', href, content }
  }

  function inlines(tokens: Token[]): ReaderInline[] {
    const result: ReaderInline[] = []
    for (const token of tokens) {
      switch (token.type) {
        case 'readerMath':
        case 'readerDisplay':
          result.push({
            type: 'math',
            tex: (token as MathToken).tex,
            ...(token.type === 'readerDisplay' ? { display: true } : {}),
          })
          break
        case 'readerNoteRef': {
          const { key } = token as NoteToken
          result.push(builder.reference('footnote', `footnote:${key}`, noteNumber(key)))
          break
        }
        case 'strong':
        case 'em': {
          const item = token as Tokens.Strong | Tokens.Em
          result.push({ type: item.type === 'em' ? 'emphasis' : 'strong', content: inlines(item.tokens) })
          break
        }
        case 'codespan':
          result.push({ type: 'code', text: (token as Tokens.Codespan).text })
          break
        case 'link': {
          const link = token as Tokens.Link
          const content = inlines(link.tokens)
          const href = safeLink(link.href)
          if (href) result.push(linkInline(href, content))
          else result.push(...content)
          break
        }
        case 'image':
          result.push(...textInline((token as Tokens.Image).text))
          break
        case 'br':
          result.push(...textInline(' '))
          break
        case 'text': {
          const text = token as Tokens.Text
          result.push(...(text.tokens?.length ? inlines(text.tokens) : textInline(text.text)))
          break
        }
        default:
          result.push(...textInline('text' in token && typeof token.text === 'string' ? token.text : token.raw))
      }
    }
    return result
  }

  function blocks(tokens: Token[], parent?: ReaderBlock[]) {
    for (const token of tokens) {
      if (builder.full) break
      switch (token.type) {
        case 'heading': {
          const item = token as Tokens.Heading
          const content = inlines(item.tokens)
          const raw = plainText(content)
          const { title, number } = headingNumber(raw)
          const base =
            raw
              .toLowerCase()
              .trim()
              .replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, '')
              .replace(/\s+/g, '-') || 'heading'
          let slug = base
          let duplicate = nextSuffix.get(base) ?? 1
          while (slugs.has(slug)) slug = `${base}-${duplicate++}`
          slugs.add(slug)
          nextSuffix.set(base, duplicate)
          if (!parent) builder.section(item.depth, headingKind(item.depth - 1), title, { number, label: slug })
          const block = builder.add({ type: 'heading', level: item.depth, content }, parent)
          if (block)
            builder.target(block, [slug, `#${slug}`, `#${encodeURIComponent(slug)}`, number && `§${number}`], {
              number,
              title,
              name: 'Section',
            })
          break
        }
        case 'paragraph':
        case 'text': {
          const item = token as Tokens.Paragraph | Tokens.Text
          let inline: Token[] = []
          const flush = () => {
            let run: ReaderInline[] = []
            const prose = () => {
              if (run.some((part) => part.type !== 'text' || part.text.trim())) {
                builder.add({ type: 'paragraph', content: run }, parent)
              }
              run = []
            }
            for (const part of separateDisplays(inlines(inline))) {
              if (isDisplayTex(part)) {
                prose()
                builder.add({ type: 'equation', tex: part.tex }, parent)
              } else run.push(part)
            }
            prose()
            inline = []
          }
          const addImage = (image: Tokens.Image, link?: Pick<Tokens.Link, 'href' | 'tokens'>) => {
            flush()
            const href = link && safeLink(link.href)
            builder.add(
              {
                type: 'figure',
                image: safeLink(image.href),
                caption: textInline(image.title ?? ''),
                alt: image.text,
                ...(link && href ? { body: [linkInline(href, inlines(link.tokens))] } : {}),
              },
              parent,
            )
          }
          for (const part of item.tokens ?? [item]) {
            if (part.type === 'image') {
              addImage(part as Tokens.Image)
              continue
            }
            if (part.type !== 'link') {
              inline.push(part)
              continue
            }
            const link = part as Tokens.Link
            for (const { tokens, image } of splitLinkedImages(link.tokens)) {
              if (image) addImage(image, { href: link.href, tokens })
              else inline.push({ ...link, tokens })
            }
          }
          flush()
          break
        }
        case 'readerDisplay':
          builder.add({ type: 'equation', tex: (token as MathToken).tex }, parent)
          break
        case 'blockquote': {
          const content: ReaderBlock[] = []
          if (builder.add({ type: 'quote', blocks: content }, parent))
            blocks((token as Tokens.Blockquote).tokens, content)
          break
        }
        case 'list': {
          const list = token as Tokens.List
          const items: ReaderBlock[][] = []
          if (
            builder.add(
              {
                type: 'list',
                ordered: list.ordered,
                start: typeof list.start === 'number' ? list.start : undefined,
                items,
              },
              parent,
            )
          ) {
            for (const item of list.items) {
              if (builder.full) break
              const content: ReaderBlock[] = []
              items.push(content)
              blocks(item.tokens, content)
            }
          }
          break
        }
        case 'code': {
          const code = token as Tokens.Code
          builder.add({ type: 'code', text: code.text, language: code.lang?.split(/\s+/, 1)[0] }, parent)
          break
        }
        case 'table': {
          const table = token as Tokens.Table
          builder.add(
            {
              type: 'table',
              rows: [table.header, ...table.rows].map((row) => row.map((cell) => inlines(cell.tokens))),
              headerRows: 1,
            },
            parent,
          )
          break
        }
        case 'readerNote': {
          const note = token as NoteToken
          const content: ReaderBlock[] = []
          const number = noteNumber(note.key)
          const block = builder.add({ type: 'footnote', number, blocks: content }, parent)
          if (block) {
            builder.target(block, [`footnote:${note.key}`], { number })
            blocks(note.tokens ?? [], content)
          }
          break
        }
        case 'space':
        case 'hr':
          break
        default:
          builder.add({ type: 'paragraph', content: textInline(token.raw.trim()) }, parent)
      }
    }
  }

  blocks(markdown.lexer(source))
}
