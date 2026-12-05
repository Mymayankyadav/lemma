import katex, { ParseError } from 'katex'
import type { DocumentBuilder } from './document'
import { MAX_TEX_DEPTH, texReferenceCommands } from './latex-inline'
import { TexCursor } from './latex-syntax'
import type { ReaderBlock, ReaderInline, ReaderSection } from './types'

// KaTeX exposes this parser without building HTML or MathML. Use it only to
// distinguish unsupported control sequences from recognized math commands.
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

export function prepareMath(builder: DocumentBuilder, defaults: ReadonlyMap<string, string>) {
  const commandKnown = new Map<string, boolean>()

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

  function normalize(source: string, depth = 0): () => string {
    if (depth >= MAX_TEX_DEPTH) {
      builder.warn('LaTeX math macro nesting limit reached.')
      return () => source
    }
    const pieces: (() => string)[] = []
    const commands = /\\([A-Za-z@]+\*?|[^\n])/g
    let start = 0
    for (let token = commands.exec(source); token; token = commands.exec(source)) {
      const name = token[1].replace(/\*$/, '')
      const spelling = '\\' + name
      const cursor = new TexCursor(source)
      cursor.index = commands.lastIndex
      if (Object.hasOwn(texReferenceCommands, name)) {
        if (name === 'cite') {
          if (cursor.argument('[') !== undefined) cursor.argument('[')
        }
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
      } else if (defaults.has(spelling)) {
        const optional = normalize(cursor.argument('[') ?? defaults.get(spelling)!, depth + 1)
        const prefix = source.slice(start, commands.lastIndex)
        pieces.push(() => prefix + '{' + optional() + '}')
        start = commands.lastIndex = cursor.index
      } else if (!Object.hasOwn(builder.document.macros, spelling) && !known(spelling)) {
        builder.warn('Unknown LaTeX command ' + spelling + '.')
      }
    }
    if (!pieces.length) return () => source
    const tail = source.slice(start)
    return () => pieces.map((resolve) => resolve()).join('') + tail
  }

  function inline(content: ReaderInline[]) {
    for (const item of content) {
      if (item.type === 'math') {
        const resolve = normalize(item.tex)
        builder.afterReferences(() => {
          item.tex = resolve()
        })
      } else if ('content' in item && item.content) inline(item.content)
    }
  }
  function blocks(content: ReaderBlock[]) {
    for (const block of content) {
      if (block.type === 'equation' && block.tex !== undefined) {
        const resolve = normalize(block.tex)
        builder.afterReferences(() => {
          block.tex = resolve()
        })
      } else if (block.type === 'table') {
        for (const row of block.rows) for (const cell of row) inline(cell)
      } else if ('content' in block) inline(block.content)
      else if (block.type === 'figure') {
        inline(block.caption)
        if (block.body) inline(block.body)
        if (block.blocks) blocks(block.blocks)
      } else if ('blocks' in block && block.blocks) blocks(block.blocks)
      else if (block.type === 'list') for (const item of block.items) blocks(item)
    }
  }
  const visit = (sections: ReaderSection[]) => {
    for (const section of sections) {
      blocks(section.blocks)
      visit(section.children)
    }
  }
  visit(builder.document.sections)
  for (const [key, value] of Object.entries(builder.document.macros)) {
    const resolve = normalize(value)
    builder.afterReferences(() => {
      builder.document.macros[key] = resolve()
    })
  }
}
