import { prepareReaderFigure } from '../_shared/reader-figure.generated.ts'

export function validateReaderFigure(spec: unknown, field: 'spec' | 'figure') {
  const result = prepareReaderFigure(spec)
  if (!result.ok) throw Error(`${field} ${result.message}`)
}
