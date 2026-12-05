export interface EpubNode {
  tag: string
  attrs: Record<string, string>
  children: EpubChild[]
  mathml?: string
  mathText?: string
}

export type EpubChild = EpubNode | string
export interface EpubMarkup {
  root?: EpubNode
  truncated: boolean
}

export type ReadEpubMarkup = (kind: 'xml' | 'html', source: string) => Promise<EpubMarkup>
