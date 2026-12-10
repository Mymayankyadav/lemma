import { DocumentBuilder, plainText, textInline } from './document'
import { TexCursor } from './latex-syntax'
import { safeLink } from './paths'
import type { ReaderInline, ReferenceStyle } from './types'

export const MAX_TEX_DEPTH = 40
export type TexFootnote = (source: TexCursor, mark?: string) => ReaderInline
export const texMacroCommands = new Set(['newcommand', 'renewcommand', 'DeclareMathOperator', 'def'])

export interface TexInlineContext {
  builder: DocumentBuilder
  inline: (tex: string, display?: boolean) => ReaderInline
  hasMacro: (name: string) => boolean
  macro: (cursor: TexCursor, command: string, starred: boolean) => void
  scope: <T>(work: () => T) => T
  footnote?: TexFootnote
  consume?: (cursor: TexCursor, command: string) => boolean
}

const symbols: Readonly<Record<string, string>> = {
  '%': '%',
  $: '$',
  '&': '&',
  '#': '#',
  _: '_',
  '{': '{',
  '}': '}',
  ' ': ' ',
  ',': ' ',
  ';': ' ',
  ':': ' ',
  '!': '',
  '\\': ' ',
  '~': ' ',
  '-': '',
  textbackslash: '\\',
  TeX: 'TeX',
  LaTeX: 'LaTeX',
  ldots: '…',
  dots: '…',
  textemdash: '—',
  textendash: '–',
  textquotedblleft: '“',
  textquotedblright: '”',
  textquoteleft: '‘',
  textquoteright: '’',
  quad: ' ',
  qquad: ' ',
  enspace: ' ',
  thinspace: ' ',
}

const emphasis = new Set([
  'emph',
  'textit',
  'textsl',
  'textbf',
  'textsc',
  'textnormal',
  'textrm',
  'textsf',
  'texttt',
  'textup',
  'mbox',
])
export const texReferenceCommands: Readonly<Record<string, ReferenceStyle>> = {
  ref: 'ref',
  eqref: 'eqref',
  cref: 'cref',
  Cref: 'cref',
  autoref: 'autoref',
  cite: 'cite',
}

export function inlineTex(input: string | TexCursor, context: TexInlineContext, depth = 0, group = false): ReaderInline[] {
  const cursor = typeof input === 'string' ? new TexCursor(input) : input
  const { source } = cursor
  if (depth >= MAX_TEX_DEPTH) {
    context.builder.warn('LaTeX nesting limit reached.')
    const remaining = group ? cursor.explicitGroup() : { body: cursor.slice(cursor.index), closed: true }
    if (!group) cursor.index = source.length
    if (!remaining.closed) context.builder.warn('Unclosed LaTeX group.')
    return textInline(remaining.body.source)
  }
  const result: ReaderInline[] = []
  const next = /[\\$~{}]/g
  for (let start = cursor.index; start < source.length; start = cursor.index) {
    next.lastIndex = start
    const token = next.exec(source)
    result.push(...textInline(source.slice(start, token?.index ?? source.length)))
    if (!token) {
      cursor.index = source.length
      break
    }
    cursor.index = token.index + 1
    if (token[0] === '\\') {
      cursor.index--
      const command = cursor.command()
      if (command === 'begingroup') {
        for (const inline of context.scope(() => inlineTex(cursor, context, depth + 1, true))) result.push(inline)
      } else if (command === 'endgroup') {
        if (group) return result
        context.builder.warn('Unexpected LaTeX group end.')
      } else if (command) {
        for (const inline of texInlineCommand(cursor, command, context, depth)) result.push(inline)
      } else {
        cursor.index++
        result.push(...textInline('\\'))
      }
    } else if (token[0] === '$') {
      const display = source[cursor.index] === '$'
      if (display) cursor.index++
      const value = cursor.math(display ? '$$' : '$', !display)
      if (value !== undefined) result.push(context.inline(value, display))
      else result.push(...textInline(display ? '$$' : '$'))
    } else if (token[0] === '~') result.push(...textInline(' '))
    else if (token[0] === '{') {
      cursor.index--
      const group = cursor.argumentCursor()
      if (group !== undefined) {
        for (const inline of context.scope(() => inlineTex(group, context, depth + 1))) result.push(inline)
      } else {
        cursor.index++
        result.push(...textInline('{'))
      }
    } else result.push(...textInline('}'))
  }
  if (group) context.builder.warn('Unclosed LaTeX group.')
  return result
}

export function texInlineCommand(
  cursor: TexCursor,
  command: string,
  context: TexInlineContext,
  depth: number,
): ReaderInline[] {
  const { builder, footnote, inline, macro, scope } = context
  if (context.consume?.(cursor, command)) return []
  if (Object.hasOwn(symbols, command)) return textInline(symbols[command])
  if (command === '(' || command === '[') {
    const tex = cursor.math(command === '(' ? '\\)' : '\\]', command === '(')
    if (tex !== undefined) return [inline(tex, command === '[')]
    builder.warn('Unclosed LaTeX math delimiter.')
    return textInline('\\' + command)
  }
  if (command === 'verb' || command === 'verb*') {
    const text = cursor.verbatim()
    if (text !== undefined) return [{ type: 'code', text }]
    builder.warn('Unclosed LaTeX verbatim command.')
    return textInline('\\' + command)
  }
  if (emphasis.has(command)) {
    const argument = cursor.argumentCursor()
    if (argument === undefined) return textInline('\\' + command)
    const content = scope(() => inlineTex(argument, context, depth + 1))
    if (command === 'texttt') return [{ type: 'code', text: plainText(content) }]
    if (command === 'textbf') return [{ type: 'strong', content }]
    if (['emph', 'textit', 'textsl'].includes(command)) return [{ type: 'emphasis', content }]
    return content
  }
  const name = command.replace(/\*$/, '')
  if (texMacroCommands.has(name)) {
    macro(cursor, name, command.endsWith('*'))
    return []
  }
  if (Object.hasOwn(texReferenceCommands, name)) {
    const before = name === 'cite' ? cursor.argument('[') : undefined
    const after = before === undefined ? undefined : cursor.argument('[')
    const argument = cursor.argument()
    if (argument === undefined) {
      builder.warn('Missing argument for LaTeX command \\' + command + '.')
      return textInline('\\' + command)
    }
    const keys = argument
      .split(',')
      .map((key) => key.trim())
      .filter(Boolean)
    const result: ReaderInline[] = []
    if (before !== undefined && after !== undefined) {
      for (const inline of scope(() => inlineTex(before + ' ', context, depth + 1))) result.push(inline)
    }
    keys.forEach((key, i) => {
      if (i > 0) result.push(...textInline(', '))
      result.push(builder.reference(texReferenceCommands[name], key, '\\' + name + '{' + key + '}'))
    })
    const note = after ?? before
    if (note) {
      for (const inline of scope(() => inlineTex(', ' + note, context, depth + 1))) result.push(inline)
    }
    return result
  }
  if (command === 'href' || command === 'url') {
    const argument = cursor.argument()
    if (argument === undefined) return textInline('\\' + command)
    const label = command === 'href' ? cursor.argumentCursor() : undefined
    const content = label === undefined ? textInline(argument) : scope(() => inlineTex(label, context, depth + 1))
    const href = safeLink(argument)
    return href ? [{ type: 'link', href, content }] : content
  }
  if (command === 'footnote' && footnote) {
    const mark = cursor.argument('[')?.trim()
    const source = cursor.argumentCursor()
    if (source !== undefined) return [footnote(source, mark || undefined)]
  }

  const start = cursor.index
  // Preserve the literal command and its arguments so unknown packages do not erase text.
  while (cursor.argument('[') !== undefined || cursor.argument() !== undefined) {
    /* Collect groups. */
  }
  const raw = '\\' + command + cursor.source.slice(start, cursor.index)
  if (!context.hasMacro('\\' + command)) builder.warn('Unknown LaTeX command \\' + command + '.')
  return textInline(raw)
}
