import type {BlueprintRow} from '../../../data/exam/contract';
import type {ReadingSection} from '../shared/readingModel';

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s_*]+/g, ' ').trim();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const decimal = '\\p{Nd}+(?:\\.\\p{Nd}+)*';
const number = `(?:${decimal}|[ivxlcdm]+)`;
const labelEnd = '(?![\\p{L}\\p{N}]|\\.[\\p{L}\\p{N}])';
const decimalLabel = new RegExp(`^${decimal}$`, 'u');
const numberedLabel = new RegExp(`^${number}$`, 'u');
const sectionWord = '(?:(?:sub)?section|chapter)';
const qualifierPattern = `(?:\\b(${sectionWord})s?|§{1,2})`;
const separator = '\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*';
const splitReferences = new RegExp(separator, 'u');
const reference = number + labelEnd;
const referenceList = `${reference}(?:(?:${separator})${reference})*`;
const numberedReferences = new RegExp(`${qualifierPattern}\\s*(${referenceList})`, 'gu');
const numberedTitle = new RegExp(`^(?:${sectionWord}|§)\\s*(${number})$`, 'u');

function referenceName(value: string) {
  const name = normalize(value);
  const stripped = name.replace(/^§+\s*/, '');
  return numberedLabel.test(stripped) ? stripped : name;
}

function sectionReference(section: ReadingSection) {
  const names = [section.id, section.anchor, section.label, section.title]
    .filter((value): value is string => !!value).map(referenceName);
  const title = normalize(section.title);
  const label = referenceName(section.label ?? '');
  const bareNumber = decimalLabel.test(title) || /^[IVXLCDM]+$/.test(section.title.trim()) ||
    (title === label && numberedLabel.test(title));
  const titleNumber = bareNumber ? title : numberedTitle.exec(title)?.[1];
  const titleEnd = /\p{Nd}$/u.test(title) ? labelEnd : '(?![\\p{L}\\p{N}])';
  const titleMatch = title.length >= 3 && !titleNumber
    ? new RegExp('(?<![\\p{L}\\p{N}])' + escapePattern(title) + titleEnd, 'gu') : undefined;
  const labelMatch = label && !numberedLabel.test(label)
    ? new RegExp(`${qualifierPattern}\\s*${escapePattern(label)}${labelEnd}`, 'gu') : undefined;
  return {id: section.id, kind: section.kind, names, label, titleNumber, titleMatch, labelMatch};
}

type SectionReference = ReturnType<typeof sectionReference>;

function byQualifier(sections: readonly SectionReference[], qualifier?: string) {
  if (!qualifier) return sections.filter(section => section.kind === 'section' || section.kind === 'subsection');
  const exact = sections.filter(section => section.kind === qualifier);
  if (qualifier === 'section' && !exact.length) return sections.filter(section => section.kind === 'subsection');
  return exact;
}

function labeledSections(sections: readonly SectionReference[], prose: string) {
  const matched = new Set<SectionReference>();
  function include(label: string, qualifier?: string) {
    const matching = sections.filter(section => section.label === label || section.titleNumber === label);
    for (const section of byQualifier(matching, qualifier)) matched.add(section);
  }
  for (const [, qualifier, list] of prose.matchAll(numberedReferences)) {
    for (const label of list.split(splitReferences)) include(label, qualifier);
  }
  for (const {label, labelMatch} of sections) {
    if (!labelMatch) continue;
    for (const [, qualifier] of prose.matchAll(labelMatch)) include(label, qualifier);
  }
  return [...matched];
}

function specifiedSections(sections: readonly SectionReference[], field?: string) {
  if (!field) return [];
  const name = referenceName(field);
  const exact = sections.filter(section => section.names.includes(name));
  return exact.length ? exact : labeledSections(sections, normalize(field));
}

function* specificTitleIds(sections: readonly SectionReference[], prose: string) {
  const spans = sections.flatMap(({id, titleMatch}) => titleMatch ? [...prose.matchAll(titleMatch)].map(match => ({
    id, start: match.index, end: match.index + match[0].length,
  })) : []);
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  let enclosing: (typeof spans)[number] | undefined;
  for (const span of spans) {
    if (enclosing && span.end <= enclosing.end && (span.start > enclosing.start || span.end < enclosing.end)) continue;
    yield span.id;
    if (!enclosing || span.end > enclosing.end) enclosing = span;
  }
}

/** Match named book sections in a Path's exam blueprint, without guessing from marks. */
export function examSectionIds(
  sections: readonly ReadingSection[], blueprint: readonly BlueprintRow[], sourceId: string,
) {
  const references = sections.map(sectionReference);
  const matched = new Set<string>();
  for (const row of blueprint) {
    if (row.source && uuid.test(row.source) && row.source.toLowerCase() !== sourceId.toLowerCase()) continue;
    const specified = specifiedSections(references, row.section);
    if (specified.length) {
      for (const section of specified) matched.add(section.id);
      continue;
    }
    const prose = normalize([row.title, row.section, row.note].filter(Boolean).join(' '));
    const named = [...labeledSections(references, prose).map(section => section.id), ...specificTitleIds(references, prose)];
    if (named.length) {
      for (const id of named) matched.add(id);
    } else {
      const key = referenceName(row.key);
      for (const section of references) if (section.names.includes(key)) matched.add(section.id);
    }
  }
  return sections.filter(section => matched.has(section.id)).map(section => section.id);
}
