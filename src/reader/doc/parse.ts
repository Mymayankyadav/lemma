import { untarGzip, unzip, decodeSource } from './archive'
import { DocumentBuilder } from './document'
import { buildEpub } from './epub'
import type { ReadEpubMarkup } from './epub-markup'
import { buildLatex } from './latex'
import { buildMarkdown } from './markdown'
import { buildPdf } from './pdf'
import { readerFormat, sizeWarning, sourceKind } from './source'
import type { ReaderSource } from './source'
import type { ReaderDocument } from './types'

function bytes(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error ?? new Error('Could not read reader input.'))
    reader.readAsArrayBuffer(file)
  })
}

export async function parseReaderSource(source: ReaderSource, dom: ReadEpubMarkup): Promise<ReaderDocument> {
  const kind = sourceKind(source)
  const builder = new DocumentBuilder(readerFormat(kind))
  const warning = sizeWarning(source)
  if (warning) {
    builder.warn(warning)
    return builder.finish()
  }

  try {
    if ('extracted' in source) buildPdf(source.extracted, builder)
    else if (kind === 'pdf') {
      const { parsePdf } = await import('../../pdf/parse')
      buildPdf(await parsePdf(source), builder)
    } else if (kind === 'unknown') builder.warn('Unsupported reader file format.')
    else {
      const data = new Uint8Array(await bytes(source))
      const warn = (message: string) => builder.warn(message)
      if (kind === 'markdown') buildMarkdown(decodeSource(data, warn, source.name), builder)
      else if (kind === 'latex') buildLatex(builder, decodeSource(data, warn, source.name), source.name)
      else if (kind === 'tar.gz') buildLatex(builder, await untarGzip(data, warn))
      else {
        const members = await unzip(data, warn)
        if (kind === 'epub') await buildEpub(members, builder, dom)
        else buildLatex(builder, members)
      }
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 160) : 'Invalid reader data.'
    builder.warn('Could not finish reading ' + kind + ': ' + detail)
  }
  return builder.finish()
}
