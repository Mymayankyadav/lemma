import { Lexer, Marked, type Links, type Token, type TokensList, type TokenizerAndRendererExtension } from 'marked'

// The Reader's TeX and footnote grammar from src/reader/doc/markdown.ts. These
// are opaque to ordinary Markdown link and heading recognition.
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

// Marked can normalize whitespace in token.raw (for example, in lists). Observe
// the remaining source at top-level block boundaries to get exact source slices.
export function documentBlocks(source: string) {
  const ends = new Map<Token, number>()
  const extensions = markdown.defaults.extensions!
  const lexer = new Lexer({
    ...markdown.defaults,
    extensions: {
      ...extensions,
      block: [function (remaining, tokens) {
        if (tokens === lexer.tokens && tokens.length) ends.set(tokens[tokens.length - 1], source.length - remaining.length)
        return undefined
      }, ...(extensions.block ?? [])],
    },
  })
  const tokens = lexer.tokens
  lexer.blockTokens(source, tokens)
  if (tokens.length) ends.set(tokens[tokens.length - 1], source.length)
  return { tokens, ends }
}

// Preserve the first document-wide definition, including its title and multiline
// syntax. Copy it only when this independently rendered piece needs its context.
export function referenceContext(tokens: TokensList) {
  if (!Object.keys(tokens.links).length) return () => ''
  const definitions = new Map<string, string>()
  markdown.walkTokens(tokens, token => {
    if (token.type === 'def' && !definitions.has(token.tag)) definitions.set(token.tag, token.raw.trimEnd())
  })
  return (body: string) => {
    if (!definitions.size || !body.includes('[')) return ''
    const lexer = new Lexer(markdown.defaults)
    lexer.blockTokens(body, lexer.tokens)
    const local = lexer.tokens.links
    const needed = new Set<string>()
    lexer.tokens.links = new Proxy<Links>(tokens.links, {
      get(links, key) {
        if (typeof key === 'string' && definitions.has(key)) {
          const here = local[key], global = links[key]
          if (!here || here.href !== global.href || here.title !== global.title) needed.add(key)
        }
        return Reflect.get(links, key)
      },
    })
    // Only inline reference lookups count. A definition in the block pass
    // (including a later duplicate) is not itself a use.
    for (const item of lexer.inlineQueue) {
      lexer.state.inRawBlock = false
      lexer.inlineTokens(item.src, item.tokens)
    }
    return [...needed].map(key => definitions.get(key) + '\n\n').join('')
  }
}
