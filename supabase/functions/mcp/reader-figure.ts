import { prepareReaderFigure } from '../_shared/reader-figure.generated.ts'

type FigureField = 'spec' | 'figure'

const MAX_FIGURE_STORAGE_BYTES = 65_536
const utf8 = new TextEncoder()
const unsupportedJsonbText = /[\u0000\uD800-\uDFFF]/u

/** Byte length of the PostgreSQL jsonb text produced from the JSON RPC payload. */
export function readerJsonbByteLength(value: unknown): number {
  const json = JSON.stringify(value, (key, member: unknown) => {
    if (unsupportedJsonbText.test(key) || (typeof member === 'string' && unsupportedJsonbText.test(member))) {
      throw Error('JSONB text cannot contain NUL characters or unpaired surrogates.')
    }
    return member
  })
  if (json === undefined) throw Error('Expected a JSON value.')

  // Key ordering does not change the byte count. Keep escaped strings intact
  // while adding JSONB's separator spaces and expanding scientific notation.
  const formatted = json.replace(/"(?:[^"\\]|\\.)*"|[,:]|(-?)(\d+)(?:\.(\d+))?e([+-]\d+)/g,
    (token, sign: string, whole: string, fraction = '', exponent: string | undefined) => {
      if (token === ',' || token === ':') return token + ' '
      if (exponent === undefined) return token

      const digits = whole + fraction
      const point = whole.length + Number(exponent)
      if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
      if (point >= digits.length) return sign + digits.padEnd(point, '0')
      return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
    })
  return utf8.encode(formatted).byteLength
}

export function readerFigureSizeError(field: FigureField): Error {
  return Error(`${field} $: The figure exceeds the ${MAX_FIGURE_STORAGE_BYTES}-byte JSONB storage limit.`)
}

export function validateReaderFigure(spec: unknown, field: FigureField): unknown {
  const result = prepareReaderFigure(spec)
  if (result.figure === undefined) {
    // A figure over the renderer's compact limit also exceeds the stored limit.
    if (result.message === '$: Figure exceeds 64 KB of JSON') throw readerFigureSizeError(field)
    throw Error(`${field} ${result.message}`)
  }

  let storedBytes: number
  try {
    storedBytes = readerJsonbByteLength(result.figure.spec)
  } catch (error) {
    throw Error(`${field} $: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (storedBytes > MAX_FIGURE_STORAGE_BYTES) throw readerFigureSizeError(field)
  return result.figure.spec
}
