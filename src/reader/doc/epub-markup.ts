export const EPUB_MARKUP_CHARS = 16 * 1024
export const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'
export const MATHML_NAMESPACE = 'http://www.w3.org/1998/Math/MathML'

export const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface EpubNode {
  tag: string
  attrs: Record<string, string>
  children: EpubChild[]
  sourceId?: string
  sliceId?: string
  mathNamespace?: boolean
  mathml?: string
  mathText?: string
  anchorAliases?: string[]
}

export type EpubChild = EpubNode | string
export interface EpubMarkup {
  root?: EpubNode
  truncated: boolean
}

export type ReadEpubMarkup = (kind: 'xml' | 'html', source: string, marker: string) => Promise<EpubMarkup>
