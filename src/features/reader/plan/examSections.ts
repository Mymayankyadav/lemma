import type {BlueprintRow} from '../../../data/exam/contract';
import type {ReadingSection} from '../shared/readingModel';

const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/[\s_*]+/g, ' ').trim();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Match named book sections in a Path's exam blueprint, without guessing from marks. */
export function examSectionIds(
  sections: readonly ReadingSection[], blueprint: readonly BlueprintRow[], sourceId: string,
) {
  const rows = blueprint.filter(row => !row.source || !uuid.test(row.source) || row.source === sourceId);
  return sections.filter(section => rows.some(row => {
    const explicit = [row.section, row.key].filter((value): value is string => !!value).map(normalize);
    const names = [section.id, section.anchor, section.label, section.title]
      .filter((value): value is string => !!value).map(normalize);
    if (explicit.some(value => names.includes(value))) return true;
    const prose = normalize([row.title, row.section, row.note].filter(Boolean).join(' '));
    const title = normalize(section.title);
    if (title.length >= 3 && new RegExp('(?:^|[^\\p{L}\\p{N}])' + escapePattern(title) + '(?:$|[^\\p{L}\\p{N}])', 'u').test(prose)) return true;
    const label = normalize(section.label ?? '');
    return !!label && new RegExp('(?:section|chapter|§)\\s*' + escapePattern(label) + '(?:$|[^\\p{L}\\p{N}.])', 'u').test(prose);
  })).map(section => section.id);
}
