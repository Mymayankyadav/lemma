import type {BlueprintRow} from '../../../data/exam/contract';
import type {ReadingSection} from '../shared/readingModel';

const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/[\s_*]+/g, ' ').trim();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const number = '\\p{Nd}+(?:\\.\\p{Nd}+)*';
const numberEnd = '(?![\\p{L}\\p{N}]|\\.[\\p{L}\\p{N}])';
const numberedLabel = new RegExp(`^${number}$`, 'u');
const numberTokens = new RegExp(number, 'gu');
const sectionWord = '(?:(?:sub)?section|chapter)';
const reference = number + numberEnd;
const referenceList = `${reference}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${reference})*`;
const numberedReferences = new RegExp(
  `(?:\\b${sectionWord}s|§§)\\s*(${referenceList})|(?:\\b${sectionWord}|§)\\s*(${reference})`, 'gu',
);

function sectionNumbers(prose: string) {
  const labels = new Set<string>();
  for (const [, list, single] of prose.matchAll(numberedReferences)) {
    for (const label of (list ?? single).match(numberTokens) ?? []) labels.add(label);
  }
  return labels;
}

/** Match named book sections in a Path's exam blueprint, without guessing from marks. */
export function examSectionIds(
  sections: readonly ReadingSection[], blueprint: readonly BlueprintRow[], sourceId: string,
) {
  const rows = blueprint.filter(row => !row.source || !uuid.test(row.source) || row.source === sourceId).map(row => {
    const explicit = [row.section, row.key].filter((value): value is string => !!value).map(normalize);
    const prose = normalize([row.title, row.section, row.note].filter(Boolean).join(' '));
    return {explicit, prose, numbers: sectionNumbers(prose)};
  });
  return sections.filter(section => {
    const names = [section.id, section.anchor, section.label, section.title]
      .filter((value): value is string => !!value).map(normalize);
    const title = normalize(section.title);
    const label = normalize(section.label ?? '');
    const titleEnd = /\p{Nd}$/u.test(title) ? numberEnd : '(?![\\p{L}\\p{N}])';
    const titleMatch = title.length >= 3 && !numberedLabel.test(title)
      ? new RegExp('(?:^|[^\\p{L}\\p{N}])' + escapePattern(title) + titleEnd, 'u') : undefined;
    const labelMatch = label && !numberedLabel.test(label)
      ? new RegExp('(?:section|chapter|§)\\s*' + escapePattern(label) + '(?:$|[^\\p{L}\\p{N}.])', 'u') : undefined;
    return rows.some(row => row.explicit.some(value => names.includes(value)) || row.numbers.has(label) || row.numbers.has(title) ||
      titleMatch?.test(row.prose) || labelMatch?.test(row.prose));
  }).map(section => section.id);
}
