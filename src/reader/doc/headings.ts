import type { ReaderSectionKind, TheoremKind } from './types'

const prefixedHeading =
  /^(part|chapter|section|§)\s*(\d+(?:\.\d+)*|[A-Z](?:\.\d+)*|[IVXLCDM]+)(?:[.:]\s*|\s+|$)(.*)$/i
const numberedHeading = /^(\d+(?:\.\d+)*)(?:[.:]\s*|\s+)(\S.*)$/

export function headingNumber(text: string): { title: string; number?: string; prefix?: string } {
  const prefixed = prefixedHeading.exec(text)
  if (prefixed)
    return { title: prefixed[3].trim() || text, number: prefixed[2], prefix: prefixed[1].toLowerCase() }
  const numbered = numberedHeading.exec(text)
  return numbered ? { title: numbered[2].trim(), number: numbered[1] } : { title: text }
}

export const theoremNames: Record<TheoremKind, string> = {
  theorem: 'Theorem',
  definition: 'Definition',
  lemma: 'Lemma',
  proposition: 'Proposition',
  corollary: 'Corollary',
  example: 'Example',
  exercise: 'Exercise',
  remark: 'Remark',
}

export function theoremKind(name: string): TheoremKind | undefined {
  const key = name.toLowerCase()
  return Object.hasOwn(theoremNames, key) ? (key as TheoremKind) : undefined
}

export function headingKind(depth: number): ReaderSectionKind {
  return depth === 0 ? 'chapter' : depth === 1 ? 'section' : 'subsection'
}
