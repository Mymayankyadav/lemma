import katex, { ParseError } from 'katex'
import type { DocumentBuilder } from './document'
import { MAX_TEX_DEPTH, texReferenceCommands } from './latex-inline'
import { TexCursor } from './latex-syntax'
import type { ReaderBlock, ReaderInline } from './types'

// This KaTeX parser distinguishes unsupported command names without producing rendered output.
const mathParser = katex as typeof katex & {
  __parse?: (source: string, options: { maxExpand: number; trust: boolean }) => unknown
}
const textEscape: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '#': '\\#',
  '%': '\\%',
  '&': '\\&',
  _: '\\_',
  $: '\\$',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
}

interface Macro {
  body: string
  optional?: string
}

interface Binding {
  at: number
  value?: Macro
}

interface Formula {
  at: number
  tex: string
  update: (tex: string) => void
}

const aliasPrefix = '\\LemmaReaderBound'

function letters(index: number) {
  let suffix = ''
  do {
    suffix = String.fromCharCode(65 + (index % 26)) + suffix
    index = Math.floor(index / 26) - 1
  } while (index >= 0)
  return suffix
}

export function createLatexMath(builder: DocumentBuilder) {
  const history = new Map<string, Binding[]>()
  const scopes: Map<string, Macro | undefined>[] = []
  const formulas: Formula[] = []
  const seenInlines = new WeakSet<ReaderInline>()
  const macros = builder.document.macros
  let version = 0

  function bindingAt(name: string, at: number) {
    const bindings = history.get(name)
    if (!bindings) return
    let low = 0,
      high = bindings.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (bindings[middle].at <= at) low = middle + 1
      else high = middle
    }
    return bindings[low - 1]?.value
  }

  function bind(name: string, value: Macro | undefined) {
    const bindings = history.get(name) ?? []
    bindings.push({ at: ++version, value })
    history.set(name, bindings)
    if (value) macros[name] = value.body
    else delete macros[name]
  }

  function define(name: string, body: string, optional?: string) {
    const scope = scopes.at(-1)
    if (scope && !scope.has(name)) scope.set(name, bindingAt(name, version))
    bind(name, { body, optional })
  }

  function scope(work: () => void) {
    const saved = new Map<string, Macro | undefined>()
    scopes.push(saved)
    try {
      work()
    } finally {
      scopes.pop()
      for (const [name, value] of saved) bind(name, value)
    }
  }

  function inlines(content: ReaderInline[]): ReaderInline[] {
    for (const item of content) {
      if (item.type === 'math' && !seenInlines.has(item)) {
        seenInlines.add(item)
        formulas.push({
          at: version,
          tex: item.tex,
          update: (tex) => {
            item.tex = tex
          },
        })
      } else if ('content' in item && item.content) inlines(item.content)
    }
    return content
  }

  function equation(block: Extract<ReaderBlock, { type: 'equation' }>) {
    if (block.tex !== undefined) {
      formulas.push({
        at: version,
        tex: block.tex,
        update: (tex) => {
          block.tex = tex
        },
      })
    }
  }

  function finish() {
    const commandKnown = new Map<string, boolean>()
    const canonical = new Set<string>()
    const firstUse = formulas[0]?.at ?? version
    for (const name of Object.keys(macros)) {
      // A later first declaration can shadow an earlier built-in or undefined name.
      if (history.get(name)![0].at > firstUse) delete macros[name]
      else canonical.add(name)
    }

    const aliases = new Map<number, Map<string, string>>()
    const definitions: { key: string; macro: Macro; at: number }[] = []
    let reserved: Set<string> | undefined
    let nextAlias = 0

    function authoredNames() {
      const names = new Set(history.keys())
      const mention = (source: string) => {
        for (const token of source.matchAll(/\\LemmaReaderBound[A-Za-z@]*/g)) names.add(token[0])
      }
      for (const formula of formulas) mention(formula.tex)
      for (const bindings of history.values()) {
        for (const { value } of bindings) {
          if (!value) continue
          mention(value.body)
          if (value.optional !== undefined) mention(value.optional)
        }
      }
      return names
    }

    function nameAt(name: string, macro: Macro, at: number) {
      if (at === version && canonical.has(name)) return name
      let aliasesAt = aliases.get(at)
      if (!aliasesAt) {
        aliasesAt = new Map()
        aliases.set(at, aliasesAt)
      }
      const existing = aliasesAt.get(name)
      if (existing) return existing
      reserved ??= authoredNames()
      let key: string
      do {
        key = aliasPrefix + letters(nextAlias++)
      } while (reserved.has(key))
      aliasesAt.set(name, key)
      definitions.push({ key, macro, at })
      return key
    }

    function known(command: string) {
      const cached = commandKnown.get(command)
      if (cached !== undefined) return cached
      let recognized = true
      try {
        mathParser.__parse?.(command + '{x}{x}', { maxExpand: 20, trust: false })
      } catch (error) {
        const detail = error instanceof ParseError && (error as ParseError & { rawMessage?: string }).rawMessage
        recognized = detail !== 'Undefined control sequence: ' + command
      }
      if (commandKnown.size < 4096) commandKnown.set(command, recognized)
      return recognized
    }

    function normalize(source: string, at: number, depth = 0): () => string {
      if (depth >= MAX_TEX_DEPTH) {
        builder.warn('LaTeX math macro nesting limit reached.')
        return () => source
      }
      const pieces: (() => string)[] = []
      const commands = /\\([A-Za-z@]+\*?|[^\n])/g
      const cursor = new TexCursor(source)
      let start = 0
      for (let token = commands.exec(source); token; token = commands.exec(source)) {
        const name = token[1].length > 1 ? token[1].replace(/\*$/, '') : token[1]
        const spelling = '\\' + name
        const macro = bindingAt(spelling, at)
        cursor.index = commands.lastIndex
        if (macro) {
          const alias = nameAt(spelling, macro, at)
          const optional =
            macro.optional === undefined
              ? undefined
              : normalize(cursor.argument('[') ?? macro.optional, at, depth + 1)
          if (alias === spelling && !optional) continue
          const prefix = source.slice(start, token.index)
          const suffix = token[0].slice(spelling.length)
          const delimiter = !suffix && !optional && /[A-Za-z@]/.test(source[cursor.index] ?? '') ? ' ' : ''
          pieces.push(() => prefix + alias + suffix + (optional ? '{' + optional() + '}' : delimiter))
          start = commands.lastIndex = cursor.index
        } else if (Object.hasOwn(texReferenceCommands, name)) {
          if (name === 'cite' && cursor.argument('[') !== undefined) cursor.argument('[')
          const keys = cursor
            .argument()
            ?.split(',')
            .map((key) => key.trim())
            .filter(Boolean)
          if (!keys?.length) continue
          const references = keys.map((key) => builder.reference(texReferenceCommands[name], key))
          const prefix = source.slice(start, token.index)
          pieces.push(
            () =>
              prefix +
              '\\text{' +
              references
                .map((ref) => (ref.target ? ref.text : '??'))
                .join(', ')
                .replace(/[\\{}#%&_$~^]/g, (char) => textEscape[char]) +
              '}',
          )
          start = commands.lastIndex = cursor.index
        } else if (!known(spelling)) {
          builder.warn('Unknown LaTeX command ' + spelling + '.')
        }
      }
      if (!pieces.length) return () => source
      const tail = source.slice(start)
      return () => pieces.map((resolve) => resolve()).join('') + tail
    }

    for (const { at, tex, update } of formulas) {
      const resolve = normalize(tex, at)
      builder.afterReferences(() => update(resolve()))
    }
    for (const name of canonical) {
      const resolve = normalize(macros[name], version)
      builder.afterReferences(() => {
        macros[name] = resolve()
      })
    }
    // Resolve dependencies under the calling formula's bindings. Register each
    // alias before visiting its body so recursive macros remain KaTeX's responsibility.
    for (const { key, macro, at } of definitions) {
      const resolve = normalize(macro.body, at)
      builder.afterReferences(() => {
        macros[key] = resolve()
      })
    }
  }

  return { define, scope, inlines, equation, finish }
}
