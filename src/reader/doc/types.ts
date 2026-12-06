export type ReaderFormat = 'pdf' | 'latex' | 'epub' | 'markdown' | 'unknown'

export type TheoremKind =
  'theorem' | 'definition' | 'lemma' | 'proposition' | 'corollary' | 'example' | 'exercise' | 'remark'

export type ReaderSectionKind =
  'part' | 'chapter' | 'section' | 'subsection' | TheoremKind | 'proof' | 'figure' | 'equation' | 'other'

export interface ReaderLocation {
  sectionId: string
  blockId: string
  /** Zero-based row in a multi-line display. */
  row?: number
}

export type ReferenceStyle = 'ref' | 'eqref' | 'cref' | 'autoref' | 'cite' | 'footnote' | 'link'

export type ReaderInline =
  | { type: 'text' | 'code'; text: string }
  | { type: 'math'; tex: string; display?: true }
  | { type: 'mathml'; mathml: string; text?: string; display?: true }
  | { type: 'emphasis' | 'strong'; content: ReaderInline[] }
  | { type: 'link'; href: string; content: ReaderInline[] }
  | {
      type: 'reference'
      style: ReferenceStyle
      key: string
      text: string
      target?: ReaderLocation
      content?: ReaderInline[]
    }

export interface EquationRow {
  number?: string
  label?: string
}

export type BlockContent =
  | { type: 'heading'; level: number; content: ReaderInline[] }
  | { type: 'paragraph'; content: ReaderInline[] }
  | { type: 'theorem'; kind: TheoremKind; name?: string; number?: string; title?: string; blocks: ReaderBlock[] }
  | { type: 'proof'; title?: string; blocks: ReaderBlock[] }
  | {
      type: 'equation'
      tex?: string
      mathml?: string
      text?: string
      number?: string
      label?: string
      rows?: EquationRow[]
    }
  | { type: 'list'; ordered: boolean; start?: number; items: ReaderBlock[][] }
  | { type: 'quote'; blocks: ReaderBlock[] }
  | { type: 'code'; text: string; language?: string }
  | {
      type: 'figure'
      image?: string
      images?: string[]
      caption: ReaderInline[]
      body?: ReaderInline[]
      blocks?: ReaderBlock[]
      number?: string
      alt?: string
    }
  | { type: 'table'; rows: ReaderInline[][][]; headerRows?: number; caption?: ReaderInline[] }
  | { type: 'footnote'; number: string; blocks: ReaderBlock[] }

export type ReaderBlock = BlockContent & {
  id: string
  /** One-based physical PDF page, independent of printed page labels. */
  page?: number
}

export interface ReaderSection {
  id: string
  kind: ReaderSectionKind
  title: string
  number?: string
  label?: string
  pageFrom?: number
  pageTo?: number
  blocks: ReaderBlock[]
  children: ReaderSection[]
  words: number
  minutes: { original: number; explained: number; crash: number }
}

export interface ReaderAsset {
  mediaType?: string
  bytes: Uint8Array
}

export interface ReaderDocument {
  format: ReaderFormat
  title?: string
  sections: ReaderSection[]
  /** Each key is a label, source anchor, or printed reference. The first target wins if ambiguous. */
  references: Record<string, ReaderLocation>
  macros: Record<string, string>
  assets: Record<string, ReaderAsset>
  warnings: string[]
}
