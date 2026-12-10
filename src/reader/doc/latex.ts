import { MAX_EXPANDED_BYTES, decode, decodeSource } from './archive'
import { DocumentBuilder, plainText, textInline } from './document'
import { theoremKind, theoremNames } from './headings'
import { inlineTex, MAX_TEX_DEPTH, texInlineCommand, texMacroCommands } from './latex-inline'
import type { TexFootnote, TexInlineContext } from './latex-inline'
import { createLatexMath } from './latex-math'
import { cleanTex, hasDocumentClass, joinTex, splitTex, stripTableRules, TexCursor, verbatimEnvs } from './latex-syntax'
import { archivePath, imageType } from './paths'
import type { EquationRow, ReaderBlock, ReaderInline, ReaderSectionKind, TheoremKind } from './types'

const sectioning = ['part', 'chapter', 'section', 'subsection', 'subsubsection'] as const
type Sectioning = (typeof sectioning)[number]
const sectionNames = ['Part', 'Chapter', 'Section', 'Section', 'Section']
const mathEnvs = new Set(['equation', 'align', 'gather', 'multline', 'displaymath', 'alignat', 'flalign'])
function roman(value: number) {
  if (!value || value > 3999) return String(value)
  const digits: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ]
  let text = ''
  for (const [number, symbol] of digits) {
    const count = Math.floor(value / number)
    text += symbol.repeat(count)
    value -= count * number
  }
  return text
}

const noteCommands = new Set(['label', 'tag', 'tag*', 'nonumber', 'notag'])
const standardEnvs = new Set([
  'itemize',
  'enumerate',
  'description',
  'quote',
  'quotation',
  'center',
  'flushleft',
  'flushright',
  'figure',
  'table',
  'tabular',
  'tabularx',
  'thebibliography',
])
const optionalEnvArguments = new Set(['figure', 'table', 'itemize', 'enumerate', 'description', 'lstlisting', 'minted'])

interface Theorem {
  title: string
  kind: TheoremKind
  counter?: string
  within?: string
}

type LabelBlock = {
  block?: ReaderBlock
  number?: string
  name?: string
  title?: string
  pending?: string[]
}
type TableBlock = Extract<ReaderBlock, { type: 'table' }>
type LatexMath = ReturnType<typeof createLatexMath>
type PendingFootnote = {
  key: string
  number: string
  source: TexCursor
  bindings: ReturnType<LatexMath['snapshot']>
}
type ParagraphFlow = { content: ReaderInline[]; footnotes: PendingFootnote[] }

const ignoredCommands = new Set([
  'documentclass',
  'usepackage',
  'RequirePackage',
  'bibliographystyle',
  'theoremstyle',
  'author',
  'date',
  'thanks',
  'pagestyle',
  'thispagestyle',
  'geometry',
  'setlength',
  'addtolength',
  'hypersetup',
  'includeonly',
])
const noOutputCommands = new Set([
  'maketitle',
  'tableofcontents',
  'listoffigures',
  'listoftables',
  'noindent',
  'indent',
  'newpage',
  'clearpage',
  'cleardoublepage',
  'smallskip',
  'medskip',
  'bigskip',
  'hfill',
  'vfill',
  'qedhere',
  'protect',
])

function removeMathNotes(raw: string) {
  const labels: string[] = []
  let tag: string | undefined
  let starredTag = false
  let suppress = false
  const fragments: string[] = []
  const commands = /\\([A-Za-z@]+\*?|[^\n])|[{}]/g
  let depth = 0,
    start = 0
  for (let match = commands.exec(raw); match; match = commands.exec(raw)) {
    if (match[0] === '{') depth++
    else if (match[0] === '}') depth = Math.max(0, depth - 1)
    if (depth || !noteCommands.has(match[1])) continue
    const cursor = new TexCursor(raw)
    cursor.index = commands.lastIndex
    const name = match[1]
    if (name === 'nonumber' || name === 'notag') suppress = true
    else {
      const argument = cursor.argument()?.trim()
      if (!argument) continue
      if (name === 'label') labels.push(argument)
      else {
        tag = argument
        starredTag = name === 'tag*'
      }
    }
    fragments.push(raw.slice(start, match.index))
    start = commands.lastIndex = cursor.index
  }
  fragments.push(raw.slice(start))
  return { tex: fragments.join('').trim(), tag, starredTag, suppress, labels }
}

function takeLabels(source: string) {
  const labels: string[] = []
  const pieces: string[] = []
  const commands = /\\([A-Za-z@]+\*?|[^\n])/g
  const cursor = new TexCursor(source)
  let start = 0
  for (let token = commands.exec(source); token; token = commands.exec(source)) {
    if (token[1] !== 'label') continue
    cursor.index = commands.lastIndex
    const label = cursor.argument()?.trim()
    if (!label) continue
    pieces.push(source.slice(start, token.index))
    start = commands.lastIndex = cursor.index
    labels.push(label)
  }
  pieces.push(source.slice(start))
  return { labels, text: pieces.join('') }
}

function mainFile(files: ReadonlyMap<string, Uint8Array>, builder: DocumentBuilder) {
  const texFiles = [...files.keys()].filter((path) => /\.(?:tex|ltx|latex)$/i.test(path)).sort()
  const withClass = texFiles.filter((file) => hasDocumentClass(decode(files.get(file)!)))
  const candidates = withClass.length ? withClass : texFiles
  const order = (file: string) =>
    (file.split('/').length - 1) * 2 + (/^(?:.*\/)?(?:main|paper|article|book)\.tex$/i.test(file) ? 0 : 1)
  candidates.sort((a, b) => order(a) - order(b))
  if (candidates.length > 1)
    builder.warn('Multiple LaTeX main files were possible. Using ' + candidates[0].slice(0, 120) + '.')
  if (!withClass.length && texFiles.length) builder.warn('No LaTeX document class found in the archive.')
  return candidates[0]
}

class LatexReader {
  readonly #theorems = new Map<string, Theorem>()
  readonly #numberWithin = new Map<string, string>()
  readonly #math: LatexMath
  readonly #counters = new Map<string, number>()
  readonly #sectionNumbers = sectioning.map(() => 0)
  readonly #sectionOrdinals = sectioning.map(() => 0)
  readonly #activeFiles = new Set<string>()
  readonly #loadedBibliographies = new Set<string>()
  readonly #graphicPaths: string[] = []
  readonly #updateTitles: (() => void)[] = []
  #mainPath = ''
  #expanded = 0
  #bibliographyItems = 0
  #footnotes = 0
  #footnoteIds = 0
  #documentClass = ''
  #standardBook = false
  #chaptered = false
  #sectionDepth?: number
  #appendix = false
  #lastSectionNumber?: string
  #lastLabel?: LabelBlock
  #floatTables?: TableBlock[]

  constructor(
    readonly builder: DocumentBuilder,
    readonly files: ReadonlyMap<string, Uint8Array>,
  ) {
    this.#math = createLatexMath(builder)
  }

  private inlineContext(footnote?: TexFootnote): TexInlineContext {
    return {
      builder: this.builder,
      inline: this.#math.inline,
      hasMacro: this.#math.hasMacro,
      macro: (cursor, command, starred) => this.macro(cursor, command, starred),
      scope: this.#math.scope,
      footnote,
    }
  }

  private inlines(source: string, depth: number) {
    return this.#math.scope(() => inlineTex(source, this.inlineContext(), depth))
  }

  private scope<T>(work: () => T): T {
    const label = this.#lastLabel
    try {
      return this.#math.scope(work)
    } finally {
      this.#lastLabel = label
    }
  }

  run(source: string, file: string) {
    this.#mainPath = file
    this.file(source, file, true, 0)
    if (!this.#bibliographyItems && !this.builder.full) this.bibliographyFile(file, [], 0)
    this.#math.finish()
    for (const update of this.#updateTitles) this.builder.afterReferences(update)
  }

  file(source: string, file: string, visible: boolean, depth: number) {
    const clean = this.expandFile(source, file, depth)
    if (!clean) return
    const document = /(?:^|[^\\])\\begin\s*\{document\}/.exec(clean.source)
    if (document && depth === 0) {
      const end = document.index + document[0].length
      const begin = clean.source.lastIndexOf('\\begin', end - 1)
      this.parse(clean.slice(0, begin), file, { visible: false, depth })
      clean.index = end
      this.parse(clean, file, { visible, depth, until: 'document' })
    } else this.parse(clean, file, { visible, depth })
  }

  expandFile(source: string, file: string, depth: number): TexCursor | undefined {
    if (this.#activeFiles.has(file)) {
      this.builder.warn('Cyclic LaTeX include: ' + file.slice(0, 120))
      return
    }
    if (depth >= MAX_TEX_DEPTH || this.#expanded + source.length > MAX_EXPANDED_BYTES) {
      this.builder.warn('LaTeX include or expansion limit reached.')
      return
    }
    this.#expanded += source.length
    this.#activeFiles.add(file)
    try {
      const clean = new TexCursor(cleanTex(source), () => file)
      const parts: TexCursor[] = []
      const commands = /\\([A-Za-z@]+\*?|[^\n])/g
      let start = 0
      for (let token = commands.exec(clean.source); token; token = commands.exec(clean.source)) {
        clean.index = commands.lastIndex
        const command = token[1]
        if (command === 'begin') {
          const name = clean.argument()
          if (name && verbatimEnvs.has(name)) clean.environment(name, true)
        } else if (command === 'verb' || command === 'verb*') clean.verbatim()
        else if (command === 'url' || command === 'href') clean.argument()
        else if (command === 'input' || command === 'include') {
          const request = (clean.argument() ?? this.unbracedFile(clean))?.trim()
          const name =
            request &&
            this.resolvePaths(request, file)
              .flatMap((path) => [path, path + '.tex'])
              .find((path) => this.files.has(path))
          parts.push(clean.slice(start, token.index))
          if (name) {
            const source = decodeSource(this.files.get(name)!, (message) => this.builder.warn(message), name)
            const included = this.expandFile(source, name, depth + 1)
            if (included && command === 'include') {
              parts.push(new TexCursor('\n\n'), included, new TexCursor('\n\n'))
            } else if (included?.source) {
              const lineBreak = /[ \t]*\n/y
              lineBreak.lastIndex = clean.index
              const endsWithLine = included.source.endsWith('\n')
              // A line boundary at the end of a file is a space in running text.
              // Share it with the following line boundary when both are present.
              parts.push(endsWithLine && lineBreak.test(clean.source) ? included.slice(0, -1) : included)
              if (!/\s$/.test(included.source)) parts.push(new TexCursor(' '))
            }
          } else
            this.builder.warn(
              request
                ? 'Missing or invalid LaTeX include: ' + request.slice(0, 120)
                : 'Missing LaTeX include path.',
            )
          start = clean.index
        }
        commands.lastIndex = clean.index
      }
      const tail = clean.slice(start)
      return parts.length ? joinTex([...parts, tail]) : tail
    } finally {
      this.#activeFiles.delete(file)
    }
  }

  parse(
    cursor: TexCursor,
    file: string,
    options: {
      visible: boolean
      depth: number
      parent?: ReaderBlock[]
      until?: string
      flow?: ParagraphFlow
      group?: boolean
    },
  ) {
    const { visible, depth, parent, until } = options
    const builder = this.builder
    if (depth >= MAX_TEX_DEPTH) {
      builder.warn('LaTeX nesting limit reached.')
      const remaining = options.group ? cursor.explicitGroup() : { body: cursor.slice(cursor.index), closed: true }
      if (visible) {
        const content = textInline(remaining.body.source)
        if (options.flow) options.flow.content.push(...content)
        else builder.add({ type: 'paragraph', content }, parent)
      }
      if (!options.group) cursor.index = cursor.source.length
      if (!remaining.closed) builder.warn('Unclosed LaTeX group.')
      return
    }

    const flow = options.flow ?? { content: [], footnotes: [] }
    const footnote = (source: TexCursor, mark?: string) => {
      const number = mark ?? String(++this.#footnotes)
      const key = 'footnote:' + ++this.#footnoteIds
      flow.footnotes.push({ key, number, source, bindings: this.#math.snapshot() })
      return builder.reference('footnote', key, number)
    }
    const inlineContext = this.inlineContext(visible ? footnote : undefined)
    const flush = () => {
      const content = flow.content
      if (content[0]?.type === 'text') content[0].text = content[0].text.trimStart()
      const last = content.at(-1)
      if (last?.type === 'text') last.text = last.text.trimEnd()
      if (content.some((item) => item.type !== 'text' || item.text.trim()))
        builder.add({ type: 'paragraph', content }, parent)
      flow.content = []
      const pending = flow.footnotes
      flow.footnotes = []
      for (const note of pending) {
        const blocks: ReaderBlock[] = []
        const block = builder.add({ type: 'footnote', number: note.number, blocks }, parent)
        if (!block) break
        builder.target(block, [note.key], { number: note.number })
        const previous = this.#lastLabel
        this.#lastLabel = { block, number: note.number, name: 'Footnote' }
        this.#math.scope(
          () =>
            this.parse(note.source, file, {
              visible,
              depth: depth + 1,
              parent: blocks,
            }),
          note.bindings,
        )
        this.#lastLabel = previous
      }
    }
    const append = (text: string) => {
      if (visible && text) flow.content.push(...textInline(text.replace(/\s+/g, ' ')))
    }

    const next = /[\\$~{}]|\n[ \t]*\n[\n \t]*/g
    while (cursor.index < cursor.source.length && !builder.full) {
      next.lastIndex = cursor.index
      const token = next.exec(cursor.source)
      append(cursor.source.slice(cursor.index, token?.index ?? cursor.source.length))
      if (!token) {
        cursor.index = cursor.source.length
        break
      }
      cursor.index = token.index + 1
      if (token[0][0] === '\n') {
        cursor.index = next.lastIndex
        flush()
        continue
      }
      if (token[0] === '~' || token[0] === '}') {
        append(token[0] === '~' ? ' ' : '}')
        continue
      }
      if (token[0] === '{') {
        cursor.index--
        const argument = cursor.argumentCursor()
        if (argument === undefined) {
          builder.warn('Unclosed LaTeX group.')
          cursor.index++
          append('{')
        } else this.scope(() => this.parse(argument, file, { visible, depth: depth + 1, parent, flow }))
        continue
      }
      if (token[0] === '$') {
        const display = cursor.source[cursor.index] === '$'
        if (display) cursor.index++
        const math = cursor.math(display ? '$$' : '$', !display)
        if (math === undefined) {
          builder.warn('Unclosed LaTeX math delimiter.')
          append(display ? '$$' : '$')
        } else if (visible && display) {
          flush()
          this.equations(math, 'equation*', parent)
        } else if (visible) flow.content.push(this.#math.inline(math))
        continue
      }

      cursor.index--
      const command = cursor.command()
      if (!command) {
        cursor.index++
        append('\\')
        continue
      }
      const bare = command.replace(/\*$/, '')
      const atFile = cursor.origin?.(token.index) ?? file
      const section = sectioning.indexOf(bare as Sectioning)
      if (command === 'setcounter' && this.setSectionDepth(cursor)) continue
      if (command === 'begingroup') {
        this.scope(() => this.parse(cursor, file, { visible, depth: depth + 1, parent, flow, group: true }))
      } else if (command === 'endgroup') {
        if (options.group) return
        builder.warn('Unexpected LaTeX group end.')
      } else if (section >= 0) {
        cursor.argument('[')
        const title = cursor.argument()
        if (title === undefined) builder.warn('Missing title for LaTeX \\' + command + '.')
        else if (visible) {
          flush()
          this.heading(section, command.endsWith('*'), title, depth, parent)
        }
      } else if (command === 'begin') {
        const environment = cursor.argument()?.trim()
        if (!environment) {
          builder.warn('Missing LaTeX environment name.')
          append('\\begin')
          continue
        }
        flush()
        if (visible) this.scope(() => this.environment(cursor, environment, atFile, depth, parent))
        else if (environment !== 'document') cursor.environment(environment, verbatimEnvs.has(environment))
      } else if (command === 'end') {
        const environment = cursor.argument()?.trim()
        if (until && environment === until) {
          flush()
          return
        }
        builder.warn('Unexpected LaTeX environment end: ' + (environment ?? '(unnamed)').slice(0, 100))
      } else if (command === '[') {
        const math = cursor.math('\\]')
        if (math !== undefined && visible) {
          flush()
          this.equations(math, 'equation*', parent)
        }
        if (math === undefined) {
          builder.warn('Unclosed LaTeX display math.')
          append('\\[')
        }
      } else if (command === 'label') {
        const label = cursor.argument()?.trim()
        if (visible && label) this.label(label)
      } else if (bare === 'newtheorem') {
        this.newTheorem(cursor, command.endsWith('*'))
      } else if (texMacroCommands.has(bare)) {
        this.macro(cursor, bare, command.endsWith('*'))
      } else if (command === 'bibliography') {
        flush()
        const argument = cursor.argument() ?? ''
        if (visible)
          this.bibliographyFile(
            atFile,
            argument
              .split(',')
              .map((name) => name.trim())
              .filter(Boolean),
            depth,
          )
      } else if (command === 'title') {
        const title = cursor.argument()
        if (title) {
          const content = this.inlines(title, depth + 1)
          const initial = plainText(content)
          builder.document.title = initial
          this.#updateTitles.push(() => {
            const resolved = plainText(content)
            builder.document.title = resolved
            const lead = builder.document.sections[0]
            if (lead?.kind === 'other' && lead.title === initial) lead.title = resolved
          })
        }
      } else if (bare === 'includegraphics') {
        cursor.argument('[')
        const path = cursor.argument()?.trim()
        if (path && visible) {
          flush()
          builder.add({ type: 'figure', image: this.figureImage(path, atFile), caption: [] }, parent)
        }
      } else if (command === 'graphicspath') {
        const paths = new TexCursor(cursor.argument() ?? '')
        for (let path = paths.argument(); path !== undefined; path = paths.argument()) {
          for (const directory of this.resolvePaths(path, atFile)) this.#graphicPaths.push(directory + '/')
        }
      } else if (bare === 'numberwithin' || bare === 'counterwithin') {
        const counter = cursor.argument()?.trim()
        const within = cursor.argument()?.trim()
        if (counter && within) this.#numberWithin.set(counter, within)
      } else if (command === 'appendix') {
        this.#appendix = true
        this.#sectionNumbers.fill(0)
      } else if (command === 'par') {
        flush()
      } else if (ignoredCommands.has(command)) {
        cursor.argument('[')
        const argument = cursor.argument()
        if (command === 'documentclass' && argument) {
          this.#documentClass = argument.trim().toLowerCase()
          this.#standardBook = /^(?:book|report)$/.test(this.#documentClass)
          this.#chaptered = /^(?:book|report|amsbook|memoir|scrbook|scrreprt)$/.test(this.#documentClass)
        }
        if (['setlength', 'addtolength'].includes(command)) cursor.argument()
      } else if (!noOutputCommands.has(command)) {
        const inlines = texInlineCommand(cursor, command, inlineContext, depth)
        if (visible) {
          for (const inline of inlines) flow.content.push(inline)
        }
      }
    }
    if (!options.flow) flush()
    if (options.group && !builder.full) builder.warn('Unclosed LaTeX group.')
    if (until && !builder.full) builder.warn('Unclosed LaTeX environment: ' + until + '.')
  }

  private setSectionDepth(cursor: TexCursor) {
    const start = cursor.index
    const name = cursor.argument()?.trim()
    const value = name === 'secnumdepth' ? cursor.argument()?.trim() : undefined
    if (value && /^[+-]?\d+$/.test(value)) {
      this.#sectionDepth = Number(value)
      return true
    }
    cursor.index = start
    return false
  }

  heading(level: number, starred: boolean, raw: string, depth: number, parent?: ReaderBlock[]) {
    const builder = this.builder
    const content = this.inlines(raw, depth + 1)
    const title = plainText(content).trim()
    let number: string | undefined
    if (!parent) {
      const limit = this.#sectionDepth ?? (this.#standardBook ? 2 : 3)
      const sectionDepth = level === 0 && !this.#chaptered ? 0 : level - 1
      if (!starred && sectionDepth <= limit) {
        this.#sectionNumbers[level]++
        this.#sectionOrdinals[level]++
        if (level > 0) this.#sectionNumbers.fill(0, level + 1)
        if (level === 1) this.#chaptered = true
        number = this.sectionNumber(level)
        this.#lastSectionNumber = number
      }
      const sectionKind: ReaderSectionKind = level === 4 ? 'subsection' : (sectioning[level] as ReaderSectionKind)
      const section = builder.section(level, sectionKind, title || 'Untitled section', { number })
      if (section)
        this.#updateTitles.push(() => {
          section.title = plainText(content).trim() || 'Untitled section'
        })
    }
    const block = builder.add({ type: 'heading', level: Math.max(1, level), content }, parent)
    if (!block) return
    const name = sectionNames[level]
    this.#lastLabel = { block, number: number ?? (starred ? undefined : this.#lastSectionNumber), name, title }
    if (number)
      builder.target(block, [name + ' ' + number, ...(level >= 2 ? ['§' + number] : [])], { number, name, title })
  }

  sectionNumber(level: number) {
    const start = level <= 1 ? level : this.#chaptered && this.#documentClass !== 'amsbook' ? 1 : 2
    const appendixLevel = this.#chaptered ? 1 : 2
    return this.#sectionNumbers
      .slice(start, level + 1)
      .map((value, i) => {
        if (level === 0 && !/^ams(?:art|book|proc)$/.test(this.#documentClass)) return roman(value)
        if (this.#appendix && i === 0 && start === appendixLevel && value > 0 && value <= 26)
          return String.fromCharCode(64 + value)
        return String(value)
      })
      .join('.')
  }

  label(key: string) {
    const label = this.#lastLabel
    if (!label) {
      this.builder.warn('LaTeX label has no target: ' + key.slice(0, 100))
      return
    }
    const { block, number, name, title } = label
    if (!block) {
      label.pending?.push(key)
      return
    }
    this.builder.target(block, [key], { number, name, title })
    if (block.type === 'heading' && this.builder.current?.blocks[0] === block) this.builder.current.label ??= key
  }

  newTheorem(cursor: TexCursor, starred: boolean) {
    const name = cursor.argument()?.trim()
    const shared = cursor.argument('[')?.trim()
    const title = cursor.argument()?.trim()
    const within = cursor.argument('[')?.trim()
    if (!name || !title) {
      this.builder.warn('Incomplete LaTeX theorem declaration.')
      return
    }
    const kind = theoremKind(name) ?? theoremKind(title) ?? 'theorem'
    this.#theorems.set(name, { title, kind, counter: starred ? undefined : shared || name, within })
  }

  macro(cursor: TexCursor, command: string, starred: boolean) {
    let name = cursor.argument()?.trim()
    if (!name) {
      while (/\s/.test(cursor.source[cursor.index] ?? '')) cursor.index++
      const control = cursor.command()
      name = control && '\\' + control
    }
    if (command === 'def') {
      let i = cursor.index
      while (/[\s#1-9]/.test(cursor.source[i] ?? '')) i++
      const parameterized = cursor.source.slice(cursor.index, i).includes('#')
      cursor.index = i
      const body = cursor.argument()
      if (parameterized) {
        this.builder.warn('Parameterized LaTeX \\def is unsupported.')
        return
      }
      if (name && body !== undefined) {
        this.#math.define(name, body)
      } else this.builder.warn('Incomplete LaTeX \\def declaration.')
      return
    }
    const count = cursor.argument('[')
    const defaultArg = count === undefined ? undefined : cursor.argument('[')
    const body = cursor.argument()
    if (!name || !/^\\(?:[A-Za-z@]+|[^\s])$/.test(name) || body === undefined) {
      this.builder.warn('Incomplete LaTeX macro declaration.')
      return
    }
    if (command === 'DeclareMathOperator') {
      this.#math.define(name, '\\operatorname' + (starred ? '*' : '') + '{' + body + '}')
    } else {
      // KaTeX infers the arity of string macros from their placeholders.
      // Consume unused arguments before the body so its last command can still take following input.
      const declared = count?.trim()
      const validArity = declared !== undefined && /^[0-9]$/.test(declared)
      if (declared !== undefined && !validArity) this.builder.warn('Invalid LaTeX macro arity for ' + name + '.')
      const arity = validArity ? Number(declared) : 0
      const argumentsUsed = body.replace(/##/g, '')
      let unused = ''
      for (let i = 1; i <= arity; i++) {
        if (!argumentsUsed.includes('#' + i)) unused += '#' + i
      }
      this.#math.define(name, unused ? '\\@firstoftwo{}{' + unused + '}' + body : body, defaultArg)
    }
  }

  environment(cursor: TexCursor, environment: string, file: string, depth: number, parent?: ReaderBlock[]) {
    const builder = this.builder
    const bare = environment.replace(/\*$/, '')
    const declared = this.#theorems.get(environment) ?? this.#theorems.get(bare)
    const kind = theoremKind(bare)
    if (bare === 'proof' || declared || kind) {
      const title = cursor.argument('[')
      const titleContent = title === undefined ? undefined : this.inlines(title, depth + 1)
      const display = titleContent && plainText(titleContent)
      const blocks: ReaderBlock[] = []
      const theorem = declared ?? {
        kind: kind ?? 'theorem',
        title: kind ? theoremNames[kind] : bare,
        counter: bare,
      }
      const series = theorem.counter && this.#theorems.get(theorem.counter)
      const within = (series && series.within) || theorem.within
      const number =
        bare !== 'proof' && theorem.counter && !environment.endsWith('*')
          ? this.count(theorem.counter, within)
          : undefined
      const block =
        bare === 'proof'
          ? builder.add({ type: 'proof', title: display, blocks }, parent)
          : builder.add(
              { type: 'theorem', kind: theorem.kind, name: theorem.title, title: display, number, blocks },
              parent,
            )
      if (!block) return
      if (titleContent)
        this.#updateTitles.push(() => {
          block.title = plainText(titleContent)
        })
      const name = bare === 'proof' ? 'Proof' : theorem.title
      this.#lastLabel = { block, number: bare === 'proof' ? undefined : number, name, title: display ?? name }
      const label = this.#lastLabel
      if (number && bare !== 'proof')
        builder.target(block, [name + ' ' + number], { name, number, title: display })
      this.parse(cursor, file, { visible: true, depth: depth + 1, parent: blocks, until: environment })
      this.#lastLabel = label
      return
    }

    if (mathEnvs.has(bare) || verbatimEnvs.has(environment) || standardEnvs.has(bare) || bare === 'abstract') {
      const optional = optionalEnvArguments.has(bare) ? cursor.argument('[') : undefined
      const language =
        bare === 'minted'
          ? cursor.argument()
          : /(?:^|,)\s*language\s*=\s*([^,]+)/i.exec(optional ?? '')?.[1].trim()
      if (bare === 'tabular' || bare === 'tabularx') {
        if (bare === 'tabularx' || environment === 'tabular*') cursor.argument()
        cursor.argument('[')
        cursor.argument()
      } else if (bare === 'thebibliography' || bare === 'alignat') cursor.argument()
      const result = cursor.environment(environment, verbatimEnvs.has(environment))
      if (!result.closed) builder.warn('Unclosed LaTeX environment: ' + environment.slice(0, 100) + '.')
      const raw = result.body
      const nested = (source: TexCursor, blocks?: ReaderBlock[]) =>
        this.parse(source, file, { visible: true, depth: depth + 1, parent: blocks ?? parent })
      if (mathEnvs.has(bare)) this.equations(raw.source, environment, parent)
      else if (verbatimEnvs.has(environment))
        builder.add({ type: 'code', text: raw.source.replace(/^\n|\n$/g, ''), language }, parent)
      else if (bare === 'thebibliography') this.bibliography(raw.source, file, depth, parent)
      else if (bare === 'figure') this.figure(raw, file, depth, parent)
      else if (bare === 'table') this.floatingTable(raw, file, depth, parent)
      else if (bare === 'tabular' || bare === 'tabularx') this.table(raw.source, depth, parent)
      else if (bare === 'itemize' || bare === 'enumerate' || bare === 'description') {
        const items: ReaderBlock[][] = []
        const list = builder.add({ type: 'list', ordered: bare === 'enumerate', items }, parent)
        if (!list) return
        for (const part of splitTex(raw.source, 'item')) {
          if (!part.text.trim() || builder.full) continue
          const content: ReaderBlock[] = []
          items.push(content)
          const item = raw.slice(part.start, part.start + part.text.length)
          const label = item.argument('[')
          const previous = this.#lastLabel
          const itemLabel: LabelBlock = { number: String(items.length), name: 'item', pending: [] }
          if (bare === 'enumerate') this.#lastLabel = itemLabel
          nested(label ? joinTex([new TexCursor(label + ' '), item.slice(item.index)]) : item, content)
          this.#lastLabel = previous
          builder.target(content[0] ?? list, itemLabel.pending!, { number: itemLabel.number, name: 'item' })
        }
      } else if (bare === 'quote' || bare === 'quotation') {
        const blocks: ReaderBlock[] = []
        if (builder.add({ type: 'quote', blocks }, parent)) nested(raw, blocks)
      } else nested(raw)
      return
    }
    builder.warn('Unknown LaTeX environment: ' + environment.slice(0, 100) + '.')
    this.parse(cursor, file, { visible: true, depth: depth + 1, parent, until: environment })
  }

  count(counter: string, within?: string) {
    const { key, prefix } = this.counterPosition(counter, within)
    const value = (this.#counters.get(key) ?? 0) + 1
    this.#counters.set(key, value)
    return prefix + value
  }

  private counterPosition(
    counter: string,
    within?: string,
    seen = new Set<string>(),
  ): { key: string; prefix: string } {
    const explicit = this.#numberWithin.get(counter)
    within = explicit ?? within
    if (!within) return { key: counter, prefix: '' }
    const level = sectioning.indexOf(within as Sectioning)
    if (level >= 0) {
      const suppressChapter =
        level === 1 &&
        !explicit &&
        ['equation', 'figure', 'table'].includes(counter) &&
        (this.#documentClass === 'amsbook' || (this.#standardBook && !this.#sectionNumbers[1]))
      return {
        key: counter + ':' + this.#sectionOrdinals.slice(0, level + 1).join(':'),
        prefix: suppressChapter ? '' : this.sectionNumber(level) + '.',
      }
    }
    const parent = this.#theorems.get(within)
    if (!parent || parent.counter !== within || seen.has(counter) || seen.size >= MAX_TEX_DEPTH)
      return { key: counter, prefix: '' }
    seen.add(counter)
    const scope = this.counterPosition(within, parent.within, seen)
    const value = this.#counters.get(scope.key) ?? 0
    return { key: counter + ':' + scope.key + ':' + value, prefix: scope.prefix + value + '.' }
  }

  equations(raw: string, environment: string, parent?: ReaderBlock[]) {
    const name = environment.replace(/\*$/, '')
    const multi = !['equation', 'displaymath'].includes(name)
    const parts: ReturnType<typeof splitTex> = multi ? splitTex(raw, 'row') : [{ text: raw, start: 0 }]
    const cleaned = parts
      .map((part) => ({ ...removeMathNotes(part.text), separator: part.separator }))
      .filter((row) => row.tex || row.labels.length || row.tag)
    if (!cleaned.length) return
    const starred = environment.endsWith('*') || name === 'displaymath'
    const within = this.#chaptered && this.#documentClass !== 'amsbook' ? 'chapter' : undefined
    let multlineNumber: string | undefined
    if (name === 'multline' && !starred && !cleaned.some((row) => row.tag || row.suppress))
      multlineNumber = this.count('equation', within)
    const rows: EquationRow[] = cleaned.map((row, i) => {
      let number = row.tag
      if (!number && !row.suppress && !starred && name !== 'multline')
        number = this.count('equation', within)
      if (!number && i === cleaned.length - 1) number = multlineNumber
      return { number, label: row.labels[0] }
    })
    const body = cleaned
      .map((row, i) => row.tex + (i < cleaned.length - 1 ? (row.separator ?? '\\\\') : ''))
      .join('\n')
    const layout = ['align', 'alignat', 'flalign'].includes(name) ? 'aligned' : 'gathered'
    const tex =
      multi && (cleaned.length > 1 || body.includes('&'))
        ? '\\begin{' + layout + '}\n' + body + '\n\\end{' + layout + '}'
        : body
    const number = rows.find((row) => row.number)?.number
    const label = rows.find((row) => row.label)?.label
    const block = this.builder.add(
      { type: 'equation', tex, number, label, rows: multi ? rows : undefined },
      parent,
    )
    if (!block) return
    this.#math.equation(block)
    this.#lastLabel = { block, number, name: 'Equation' }
    rows.forEach((row, i) => {
      const labels = cleaned[i].labels
      const printed = row.number && (cleaned[i].starredTag ? row.number : '(' + row.number + ')')
      this.builder.target(
        block,
        [...labels, printed],
        { number: name === 'multline' ? number : row.number, name: 'Equation' },
        multi ? i : undefined,
      )
    })
  }

  figure(source: TexCursor, file: string, depth: number, parent?: ReaderBlock[]) {
    const labels: string[] = []
    const caption: ReaderInline[] = []
    const images: string[] = []
    let numbered = false
    const context = this.inlineContext()
    context.consume = (cursor, command) => {
      const start = cursor.index
      switch (command) {
        case 'includegraphics':
        case 'includegraphics*': {
          cursor.argument('[')
          const path = cursor.argument()?.trim()
          if (!path) break
          const origin = cursor.origin?.(start - command.length - 1) ?? file
          const image = this.figureImage(path, origin)
          if (image) images.push(image)
          return true
        }
        case 'caption':
        case 'caption*': {
          cursor.argument('[')
          const text = cursor.argument()
          if (text === undefined) break
          const extracted = takeLabels(text)
          for (const label of extracted.labels) labels.push(label)
          for (const inline of this.inlines(extracted.text, depth + 1)) caption.push(inline)
          numbered ||= command === 'caption'
          return true
        }
        case 'label': {
          const label = cursor.argument()?.trim()
          if (!label) break
          labels.push(label)
          return true
        }
        case 'centering':
        case 'raggedleft':
        case 'raggedright':
          return true
      }
      cursor.index = start
      return false
    }
    const contents = inlineTex(source, context, depth + 1)
    const visible = (item: ReaderInline) => item.type !== 'text' || !!item.text.trim()
    const start = contents.findIndex(visible)
    let end = contents.length - 1
    while (end > start && !visible(contents[end])) end--
    const body = start < 0 ? undefined : contents.slice(start, end + 1)
    const first = body?.[0]
    const last = body?.at(-1)
    if (first?.type === 'text') first.text = first.text.trimStart()
    if (last?.type === 'text') last.text = last.text.trimEnd()
    const number = numbered ? this.count('figure', this.#chaptered ? 'chapter' : undefined) : undefined
    const block = this.builder.add(
      {
        type: 'figure',
        image: images[0],
        ...(images.length > 1 ? { images } : {}),
        caption,
        number,
        body,
      },
      parent,
    )
    if (!block) return
    const name = 'Figure'
    const title = plainText(caption).trim() || undefined
    this.#lastLabel = { block, number, name, title }
    this.builder.target(block, [...labels, ...(number ? ['Fig. ' + number, 'Figure ' + number] : [])], {
      number,
      name,
      title,
    })
  }

  resolvePaths(request: string, file: string) {
    return [...new Set([archivePath(request, this.#mainPath), archivePath(request, file)])].filter(
      (path): path is string => path !== undefined,
    )
  }

  figureImage(path: string, file: string) {
    const paths = this.resolvePaths(path, file)
    const [relative] = paths
    if (!relative) {
      this.builder.warn('Invalid LaTeX image path: ' + path.slice(0, 120))
      return
    }
    const variants = [...paths, ...this.#graphicPaths.map((prefix) => archivePath(prefix + path) ?? relative)]
    const extensions = ['', '.pdf', '.png', '.jpg', '.jpeg', '.svg', '.webp']
    for (const candidate of variants) {
      for (const extension of extensions) {
        const name = candidate + extension
        const bytes = this.files.get(name)
        if (bytes) {
          this.builder.document.assets[name] ??= { bytes: bytes.slice(), mediaType: imageType(name) }
          return name
        }
      }
    }
    if (this.files.size) this.builder.warn('Missing LaTeX image: ' + relative.slice(0, 120))
    return relative
  }

  floatingTable(source: TexCursor, file: string, depth: number, parent?: ReaderBlock[]) {
    // Float metadata is separate from the rows so caption and label commands cannot become cells.
    const raw = source.source
    const tokens = /\\([A-Za-z@]+\*?|[^\n])/g
    const cursor = new TexCursor(raw)
    let start = 0
    const pieces: TexCursor[] = []
    const captions: { number?: string; labels: string[] }[] = []
    const leadingLabels: string[] = []
    let labels = leadingLabels
    for (let token = tokens.exec(raw); token; token = tokens.exec(raw)) {
      cursor.index = tokens.lastIndex
      if (token[1] === 'verb' || token[1] === 'verb*') {
        cursor.verbatim()
        tokens.lastIndex = cursor.index
        continue
      }
      if (token[1] === 'begin') {
        const name = cursor.argument()
        if (name && verbatimEnvs.has(name)) {
          cursor.environment(name, true)
          tokens.lastIndex = cursor.index
        }
        continue
      }
      if (!['caption', 'caption*', 'label'].includes(token[1])) continue
      if (token[1] !== 'label') cursor.argument('[')
      const argument = cursor.argument()
      if (argument === undefined) continue
      pieces.push(source.slice(start, token.index))
      if (token[1] === 'label') labels.push(argument.trim())
      else {
        const caption = takeLabels(argument)
        labels = caption.labels
        const number =
          token[1] === 'caption' ? this.count('table', this.#chaptered ? 'chapter' : undefined) : undefined
        captions.push({ labels, number })
        const origin = source.origin?.(token.index)
        pieces.push(new TexCursor('\n\n' + caption.text + '\n\n', () => origin))
      }
      start = tokens.lastIndex = cursor.index
    }
    pieces.push(source.slice(start))
    const tables: TableBlock[] = []
    const outerTables = this.#floatTables
    this.#floatTables = tables
    try {
      this.parse(joinTex(pieces), file, { visible: true, depth: depth + 1, parent })
    } finally {
      this.#floatTables = outerTables
    }
    if (!tables.length) return
    if (!captions.length) {
      this.builder.target(tables.at(-1)!, leadingLabels, { name: 'Table' })
      return
    }
    captions[0].labels = leadingLabels.concat(captions[0].labels)
    // Match captions and tabular blocks in source order within the float.
    for (const [i, { number, labels }] of captions.entries()) {
      const block = tables[Math.min(i, tables.length - 1)]
      this.#lastLabel = { block, number, name: 'Table' }
      this.builder.target(block, [number && 'Table ' + number, ...labels], { number, name: 'Table' })
    }
  }

  table(raw: string, depth: number, parent?: ReaderBlock[]) {
    const rows = splitTex(stripTableRules(raw), 'row')
      .filter((part) => part.text.trim())
      .map((part) => splitTex(part.text, 'cell').map((cell) => this.inlines(cell.text.trim(), depth + 1)))
    const block = this.builder.add({ type: 'table', rows }, parent)
    if (block) {
      this.#lastLabel = { block, name: 'Table' }
      this.#floatTables?.push(block)
    }
  }

  bibliography(raw: string, file: string, depth: number, parent?: ReaderBlock[]) {
    const parts = splitTex(raw, 'bibitem')
    if (parts.length < 2) return
    if (!parent) {
      this.builder.section(0, 'other', 'Bibliography')
      const block = this.builder.add({ type: 'heading', level: 1, content: textInline('Bibliography') })
      if (block) this.#lastLabel = { block, name: 'Bibliography' }
    }
    let numericItems = 0
    for (const part of parts.slice(1)) {
      if (this.builder.full) break
      const cursor = new TexCursor(part.text)
      const label = cursor.argument('[')
      const key = cursor.argument()?.trim()
      if (!key) {
        this.builder.warn('Missing LaTeX bibliography key.')
        continue
      }
      this.#bibliographyItems++
      const number = label === undefined ? String(++numericItems) : plainText(this.inlines(label, depth + 1))
      const text = part.text
        .slice(cursor.index)
        .replace(/\\newblock\s*/g, ' ')
        .trim()
      const content = this.inlines(text.replace(/\s+/g, ' '), depth + 1)
      const block = this.builder.add(
        { type: 'paragraph', content: [...textInline('[' + number + '] '), ...content] },
        parent,
      )
      if (block)
        this.builder.target(block, ['cite:' + key], { name: 'Reference', number, title: plainText(content) })
    }
    if (/\.bbl$/i.test(file)) this.#loadedBibliographies.add(file)
  }

  bibliographyFile(file: string, names: string[], depth: number) {
    const fromMain = this.#mainPath.replace(/\.[^.\/]+$/, '') + '.bbl'
    const fromFile = file.replace(/\.[^.\/]+$/, '') + '.bbl'
    const nearby = [...this.files.keys()].filter((path) => /\.bbl$/i.test(path))
    const paths = [
      fromMain,
      ...names.flatMap((name) => this.resolvePaths(name.replace(/\.(?:bib|bbl)$/i, '') + '.bbl', file)),
      fromFile,
      ...(nearby.length === 1 ? nearby : []),
    ]
    const found = paths.find((path) => path && this.files.has(path))
    if (!found) {
      if (names.length) this.builder.warn('No .bbl file found for the LaTeX bibliography.')
      return
    }
    if (this.#loadedBibliographies.has(found)) return
    this.#loadedBibliographies.add(found)
    this.file(
      decodeSource(this.files.get(found)!, (message) => this.builder.warn(message), found),
      found,
      true,
      depth + 1,
    )
  }

  unbracedFile(cursor: TexCursor) {
    const next = /\s*([^\s{}\\]+)/y
    next.lastIndex = cursor.index
    const match = next.exec(cursor.source)
    if (!match) return
    cursor.index = next.lastIndex
    return match[1]
  }
}

export function buildLatex(builder: DocumentBuilder, source: string, file: string): void
export function buildLatex(builder: DocumentBuilder, files: ReadonlyMap<string, Uint8Array>): void
export function buildLatex(
  builder: DocumentBuilder,
  input: string | ReadonlyMap<string, Uint8Array>,
  file?: string,
) {
  if (typeof input === 'string') {
    new LatexReader(builder, new Map()).run(input, file ?? 'main.tex')
    return
  }
  const main = mainFile(input, builder)
  if (main)
    new LatexReader(builder, input).run(
      decodeSource(input.get(main)!, (message) => builder.warn(message), main),
      main,
    )
  else builder.warn('The archive contains no LaTeX source.')
}
