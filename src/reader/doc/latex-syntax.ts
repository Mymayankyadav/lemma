const commandPattern = /\\([A-Za-z@]+\*?|[^\n])/y

export class TexCursor {
  index = 0
  #lastBrace?: number
  #lastBracket?: number
  readonly #lastMath = new Map<string, number>()

  constructor(
    readonly source: string,
    readonly origin?: (index: number) => string | undefined,
  ) {}

  slice(start: number, end?: number) {
    return new TexCursor(this.source.slice(start, end), this.origin && ((index) => this.origin!(start + index)))
  }

  command(): string | undefined {
    commandPattern.lastIndex = this.index
    const match = commandPattern.exec(this.source)
    if (!match) return
    this.index += match[0].length
    return match[1]
  }

  argument(open: '{' | '[' = '{'): string | undefined {
    const range = this.argumentRange(open)
    return range && this.source.slice(...range)
  }

  argumentCursor(open: '{' | '[' = '{'): TexCursor | undefined {
    const range = this.argumentRange(open)
    return range && this.slice(...range)
  }

  private argumentRange(open: '{' | '['): [number, number] | undefined {
    let start = this.index
    while (/\s/.test(this.source[start] ?? '')) start++
    if (this.source[start] !== open) return
    const close = open === '{' ? '}' : ']'
    const last =
      open === '{'
        ? (this.#lastBrace ??= this.source.lastIndexOf(close))
        : (this.#lastBracket ??= this.source.lastIndexOf(close))
    if (last <= start) return
    let depth = 1
    let braces = 0
    for (let end = start + 1; end <= last; end++) {
      const character = this.source[end]
      if (character === '\\') {
        end++
        continue
      }
      if (open === '[') {
        if (character === '{') braces++
        if (character === '}') braces = Math.max(0, braces - 1)
        if (braces) continue
      }
      if (character === open && ++depth > 100) return
      if (character === close && --depth === 0) {
        this.index = end + 1
        return [start + 1, end]
      }
    }
  }

  math(delimiter: string, inline = false): string | undefined {
    const start = this.index
    let last = this.#lastMath.get(delimiter)
    if (last === undefined) {
      last = this.source.lastIndexOf(delimiter)
      this.#lastMath.set(delimiter, last)
    }
    for (let i = start; i <= last; i++) {
      if (inline && this.source[i] === '\n') {
        let next = i + 1
        while (this.source[next] === ' ' || this.source[next] === '\t') next++
        if (this.source[next] === '\n') return
      }
      if (this.source.startsWith(delimiter, i)) {
        this.index = i + delimiter.length
        return this.source.slice(start, i)
      }
      if (this.source[i] === '\\') i++
    }
  }

  verbatim(): string | undefined {
    const delimiter = this.source[this.index]
    if (!delimiter || /\s/.test(delimiter)) return
    const close = this.source.indexOf(delimiter, this.index + 1)
    const end = this.source.indexOf('\n', this.index + 1)
    if (close < 0 || (end >= 0 && end < close)) return
    const text = this.source.slice(this.index + 1, close)
    this.index = close + 1
    return text
  }

  environment(name: string, verbatim = false): { body: TexCursor; closed: boolean } {
    const start = this.index
    let depth = 1
    const pattern = verbatim
      ? /\\(end)\s*\{([^{}\n]+)\}/g
      : /\\(begin|end)\s*\{([^{}\n]+)\}|\\([A-Za-z@]+\*?|[^\n])/g
    pattern.lastIndex = start
    for (let match = pattern.exec(this.source); match; match = pattern.exec(this.source)) {
      this.index = pattern.lastIndex
      if (skipVerbatim(this, match[3], match[1] === 'begin' ? match[2] : undefined)) {
        pattern.lastIndex = this.index
        continue
      }
      if (match[2] !== name) continue
      depth += match[1] === 'begin' ? 1 : -1
      if (depth) continue
      this.index = pattern.lastIndex
      return { body: this.slice(start, match.index), closed: true }
    }
    this.index = this.source.length
    return { body: this.slice(start), closed: false }
  }

  explicitGroup(): { body: TexCursor; closed: boolean } {
    const start = this.index
    let depth = 1
    let braces = 0
    const pattern = /\\begin\s*\{([^{}\n]+)\}|\\([A-Za-z@]+\*?|[^\n])|[{}]/g
    pattern.lastIndex = start
    for (let match = pattern.exec(this.source); match; match = pattern.exec(this.source)) {
      this.index = pattern.lastIndex
      if (skipVerbatim(this, match[2], match[1])) {
        pattern.lastIndex = this.index
        continue
      }
      // Braced arguments include unexecuted macro replacements and cannot close this outer group.
      if (match[0] === '{') braces++
      else if (match[0] === '}') braces = Math.max(0, braces - 1)
      if (braces) continue
      if (match[2] === 'begingroup') depth++
      else if (match[2] === 'endgroup' && --depth === 0)
        return { body: this.slice(start, match.index), closed: true }
    }
    this.index = this.source.length
    return { body: this.slice(start), closed: false }
  }
}

export function joinTex(parts: TexCursor[]) {
  const spans: { start: number; part: TexCursor }[] = []
  let size = 0
  for (const part of parts) {
    if (!part.source) continue
    spans.push({ start: size, part })
    size += part.source.length
  }
  return new TexCursor(spans.map(({ part }) => part.source).join(''), (index) => {
    let lo = 0,
      hi = spans.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (spans[mid].start <= index) lo = mid + 1
      else hi = mid
    }
    const span = spans[lo - 1]
    return span?.part.origin?.(index - span.start)
  })
}

export const verbatimEnvs = new Set(['verbatim', 'verbatim*', 'lstlisting', 'minted'])

function skipVerbatim(cursor: TexCursor, command?: string, environment?: string) {
  if (command === 'verb' || command === 'verb*') {
    cursor.verbatim()
    return true
  }
  if (!environment || !verbatimEnvs.has(environment)) return false
  cursor.environment(environment, true)
  return true
}

/** Strip comments while leaving literal code and URL arguments intact. */
export function cleanTex(source: string): string {
  const files = source.replace(/\r\n?/g, '\n').replace(/\u0000/g, '')
  const cursor = new TexCursor(files)
  const pattern = /%[^\n]*(?:\n[ \t]*)?|\\([A-Za-z@]+\*?|[^\n])/g
  const pieces: string[] = []
  let start = 0
  for (let match = pattern.exec(files); match; match = pattern.exec(files)) {
    cursor.index = pattern.lastIndex
    if (match[0][0] === '%') {
      pieces.push(files.slice(start, match.index))
      if (files[cursor.index] === '\n') pieces.push('\n')
      start = cursor.index
    } else if (match[1] === 'begin') {
      const name = cursor.argument()
      if (name && verbatimEnvs.has(name)) cursor.environment(name, true)
    } else if (match[1] === 'verb' || match[1] === 'verb*') {
      cursor.verbatim()
    } else if (match[1] === 'url' || match[1] === 'href') {
      cursor.argument()
    }
    pattern.lastIndex = cursor.index
  }
  if (!start) return files
  pieces.push(files.slice(start))
  return pieces.join('')
}

export function hasDocumentClass(source: string): boolean {
  const cursor = new TexCursor(cleanTex(source))
  const commands = /\\begin\s*\{([^{}\n]+)\}|\\([A-Za-z@]+\*?|[^\n])/g
  for (let token = commands.exec(cursor.source); token; token = commands.exec(cursor.source)) {
    cursor.index = commands.lastIndex
    const command = token[2]
    if (command === 'documentclass') {
      cursor.argument('[')
      if (cursor.argument()?.trim()) return true
    } else if (command === 'url' || command === 'href') cursor.argument()
    else skipVerbatim(cursor, command, token[1])
    commands.lastIndex = cursor.index
  }
  return false
}

const tableRules = new Set(['hline', 'toprule', 'midrule', 'bottomrule'])

/** Remove table formatting commands while keeping those printed as literal code. */
export function stripTableRules(source: string): string {
  const commands = /\\([A-Za-z@]+\*?|[^\n])/g
  const cursor = new TexCursor(source)
  const pieces: string[] = []
  let start = 0
  for (let token = commands.exec(source); token; token = commands.exec(source)) {
    const command = token[1]
    cursor.index = commands.lastIndex
    if (skipVerbatim(cursor, command, command === 'begin' ? cursor.argument() : undefined)) {
      commands.lastIndex = cursor.index
    } else if (tableRules.has(command)) {
      pieces.push(source.slice(start, token.index))
      start = cursor.index
    }
  }
  if (!start) return source
  pieces.push(source.slice(start))
  return pieces.join('')
}

type Separator = 'row' | 'cell' | 'item' | 'bibitem'

/** Split at commands or delimiters at the outer brace and environment depth. */
export function splitTex(
  source: string,
  separator: Separator,
): { text: string; start: number; separator?: string }[] {
  const tokens = /\\(begin|end)\s*\{([^{}\n]+)\}|\\([A-Za-z@]+\*?|[^\n])|[{}&]/g
  const cursor = new TexCursor(source)
  const parts: { text: string; start: number; separator?: string }[] = []
  let braces = 0,
    environments = 0,
    start = 0
  for (let match = tokens.exec(source); match; match = tokens.exec(source)) {
    cursor.index = tokens.lastIndex
    if (skipVerbatim(cursor, match[3], match[1] === 'begin' ? match[2] : undefined)) {
      tokens.lastIndex = cursor.index
      continue
    }
    if (match[0] === '{') braces++
    else if (match[0] === '}') braces = Math.max(0, braces - 1)
    else if (match[1] === 'begin') environments++
    else if (match[1] === 'end') environments = Math.max(0, environments - 1)
    else if (
      !braces &&
      !environments &&
      ((separator === 'row' && match[3] === '\\') ||
        (separator === 'cell' && match[0] === '&') ||
        match[3] === separator)
    ) {
      let spelling = match[0]
      if (separator === 'row') {
        if (source[cursor.index] === '*') cursor.index++
        const spacing = cursor.index
        if (source[cursor.index] === '[') cursor.argument('[')
        spelling += source.slice(spacing, cursor.index)
      }
      parts.push({ text: source.slice(start, match.index), start, separator: spelling })
      start = tokens.lastIndex = cursor.index
    }
  }
  parts.push({ text: source.slice(start), start })
  return parts
}
