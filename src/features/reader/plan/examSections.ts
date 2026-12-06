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
const separator = '\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*';
const splitReferences = new RegExp(separator, 'u');
const reference = number + labelEnd;
const referenceList = `${reference}(?:(?:${separator})${reference})*`;
const numberedReferences = new RegExp(`(?:\\b${sectionWord}s?|§{1,2})\\s*(${referenceList})`, 'gu');
const numberedTitle = new RegExp(`^(?:${sectionWord}|§)\\s*(${number})$`, 'u');

function sectionNumbers(prose: string) {
  const labels = new Set<string>();
  for (const [, list] of prose.matchAll(numberedReferences)) for (const label of list.split(splitReferences)) labels.add(label);
  return labels;
}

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
    ? new RegExp(`(?:\\b${sectionWord}|§)\\s*${escapePattern(label)}${labelEnd}`, 'u') : undefined;
  return {id: section.id, names, label, titleNumber, titleMatch, labelMatch};
}

type SectionReference = ReturnType<typeof sectionReference>;

function labeledSections(sections: readonly SectionReference[], prose: string) {
  const numbers = sectionNumbers(prose);
  return sections.filter(({label, titleNumber, labelMatch}) =>
    numbers.has(label) || (titleNumber && numbers.has(titleNumber)) || labelMatch?.test(prose));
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
    if (row.source && uuid.test(row.source) && row.source !== sourceId) continue;
    const specified = specifiedSections(references, row.section);
    const key = referenceName(row.key);
    const explicit = specified.length ? specified : references.filter(section => section.names.includes(key));
    if (explicit.length) {
      for (const section of explicit) matched.add(section.id);
      continue;
    }
    const prose = normalize([row.title, row.section, row.note].filter(Boolean).join(' '));
    for (const {id} of labeledSections(references, prose)) matched.add(id);
    for (const id of specificTitleIds(references, prose)) matched.add(id);
  }
  return sections.filter(section => matched.has(section.id)).map(section => section.id);
}
