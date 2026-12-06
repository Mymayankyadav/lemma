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
  value: Macro
}

interface Scope {
  parent?: Bindings
  history: Map<string, Binding[]>
}

interface Bindings {
  scope: Scope
  at: number
  rootAt: number
}

interface Formula {
  bindings: Bindings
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
  const root: Scope = { history: new Map() }
  const declarations: { name: string; macro: Macro }[] = []
  const formulas: Formula[] = []
  const macros = builder.document.macros
  let active = root
  let current: Bindings = { scope: root, at: 0, rootAt: 0 }
  let version = 0

  function bindingAt(name: string, bindings: Bindings) {
    for (let view: Bindings | undefined = bindings; view; view = view.scope.parent) {
      const history = view.scope.history.get(name)
      if (!history) continue
      let low = 0,
        high = history.length
      while (low < high) {
        const middle = (low + high) >>> 1
        if (history[middle].at <= view.at) low = middle + 1
        else high = middle
      }
      if (low > 0) return history[low - 1].value
    }
  }

  function define(name: string, body: string, optional?: string) {
    const macro = { body, optional }
    const history = active.history.get(name) ?? []
    const at = ++version
    current = {
      scope: active,
      at,
      rootAt: active === root ? at : current.rootAt,
    }
    history.push({ at: version, value: macro })
    active.history.set(name, history)
    declarations.push({ name, macro })
  }

  function snapshot() {
    return current
  }

  function hasMacro(name: string) {
    return bindingAt(name, current) !== undefined
  }

  function scope<T>(work: () => T, parent = current): T {
    const previousScope = active
    const previousBindings = current
    active = { parent, history: new Map() }
    current = parent
    try {
      return work()
    } finally {
      active = previousScope
      current = previousBindings
    }
  }

  function inline(source: string, display = false): ReaderInline {
    const item: Extract<ReaderInline, { type: 'math' }> = {
      type: 'math',
      tex: source.trim(),
      ...(display ? { display: true } : {}),
    }
    formulas.push({
      bindings: current,
      tex: item.tex,
      update: (tex) => {
        item.tex = tex
      },
    })
    return item
  }

  function equation(block: Extract<ReaderBlock, { type: 'equation' }>) {
    if (block.tex !== undefined) {
      formulas.push({
        bindings: current,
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
    const preserveUnbound = new Set<string>()
    const firstUse = formulas.reduce((first, formula) => Math.min(first, formula.bindings.rootAt), current.at)
    for (const [name, history] of root.history) {
      // Only use the original name in formulas when every earlier root scope had a binding.
      if (history[0].at <= firstUse) canonical.add(name)
    }

    const aliases = new Map<Bindings, Map<string, string>>()
    const definitions: { key: string; macro: Macro; bindings: Bindings }[] = []
    let reserved: Set<string> | undefined
    let nextAlias = 0

    function authoredNames() {
      const names = new Set<string>()
      const mention = (source: string) => {
        for (const token of source.matchAll(/\\LemmaReaderBound[A-Za-z@]*/g)) names.add(token[0])
      }
      for (const formula of formulas) mention(formula.tex)
      for (const { name, macro } of declarations) {
        names.add(name)
        mention(macro.body)
        if (macro.optional !== undefined) mention(macro.optional)
      }
      return names
    }

    function nameAt(name: string, macro: Macro, bindings: Bindings) {
      if (bindings === current && canonical.has(name)) return name
      let aliasesAt = aliases.get(bindings)
      if (!aliasesAt) {
        aliasesAt = new Map()
        aliases.set(bindings, aliasesAt)
      }
      const existing = aliasesAt.get(name)
      if (existing) return existing
      reserved ??= authoredNames()
      let key: string
      do {
        key = aliasPrefix + letters(nextAlias++)
      } while (reserved.has(key))
      aliasesAt.set(name, key)
      definitions.push({ key, macro, bindings })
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

    function normalize(source: string, bindings: Bindings, depth = 0): () => string {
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
        const macro = bindingAt(spelling, bindings)
        cursor.index = commands.lastIndex
        if (macro) {
          const alias = nameAt(spelling, macro, bindings)
          const optional =
            macro.optional === undefined
              ? undefined
              : normalize(cursor.argument('[') ?? macro.optional, bindings, depth + 1)
          if (alias === spelling && !optional) continue
          const prefix = source.slice(start, token.index)
          const suffix = token[0].slice(spelling.length)
          const delimiter = !suffix && !optional && /[A-Za-z@]/.test(source[cursor.index] ?? '') ? ' ' : ''
          pieces.push(() => prefix + alias + suffix + (optional ? '{' + optional() + '}' : delimiter))
          start = commands.lastIndex = cursor.index
        } else if (Object.hasOwn(texReferenceCommands, name)) {
          const before = name === 'cite' ? cursor.argument('[') : undefined
          const after = before === undefined ? undefined : cursor.argument('[')
          const keys = cursor
            .argument()
            ?.split(',')
            .map((key) => key.trim())
            .filter(Boolean)
          if (!keys?.length) continue
          const references = keys.map((key) => builder.reference(texReferenceCommands[name], key))
          const prefix = source.slice(start, token.index)
          const prenote = after === undefined ? undefined : before?.trim()
          const postnote = (after ?? before)?.trim()
          const resolvePrenote = prenote ? normalize(prenote, bindings, depth + 1) : undefined
          const resolvePostnote = postnote ? normalize(postnote, bindings, depth + 1) : undefined
          const hasNotes = resolvePrenote || resolvePostnote
          pieces.push(() => {
            const text = references
              .map((ref) => {
                if (!ref.target) return '??'
                return hasNotes ? ref.text.slice(1, -1) : ref.text
              })
              .join(', ')
              .replace(/[\\{}#%&_$~^]/g, (char) => textEscape[char])
            const leading = resolvePrenote ? resolvePrenote() + ' ' : ''
            const trailing = resolvePostnote ? ', ' + resolvePostnote() : ''
            return prefix + '\\text{' + (hasNotes ? '[' + leading + text + trailing + ']' : text) + '}'
          })
          start = commands.lastIndex = cursor.index
        } else {
          if (root.history.has(spelling)) preserveUnbound.add(spelling)
          if (!known(spelling)) builder.warn('Unknown LaTeX command ' + spelling + '.')
        }
      }
      if (!pieces.length) return () => source
      const tail = source.slice(start)
      return () => pieces.map((resolve) => resolve()).join('') + tail
    }

    for (const { bindings, tex, update } of formulas) {
      const resolve = normalize(tex, bindings)
      builder.afterReferences(() => update(resolve()))
    }
    for (const [name, history] of root.history) {
      const resolve = normalize(history.at(-1)!.value.body, current)
      builder.afterReferences(() => {
        if (!preserveUnbound.has(name)) macros[name] = resolve()
      })
    }
    // Resolve dependencies under the calling formula's bindings. Register each
    // alias before visiting its body so recursive macros remain KaTeX's responsibility.
    for (const { key, macro, bindings } of definitions) {
      const resolve = normalize(macro.body, bindings)
      builder.afterReferences(() => {
        macros[key] = resolve()
      })
    }
  }

  return { define, hasMacro, snapshot, scope, inline, equation, finish }
}
