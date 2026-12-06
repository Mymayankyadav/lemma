import type { QueryClient } from '@tanstack/react-query';
import type { ReaderGeneratedLayer, ReaderSection } from '../../../data/reader';

export type PreparationSection = Pick<ReaderSection, 'id' | 'parent_id' | 'kind'>;
export type PreparationLayer = { section_id: string; layer: ReaderGeneratedLayer };

export function preparationCoverage(sections: readonly PreparationSection[], layers: readonly PreparationLayer[]) {
  const readers = sections.filter(({ kind }) => kind === 'chapter' || kind === 'section' || kind === 'subsection');
  const units = readers.length ? readers : sections.filter(({ kind }) => kind !== 'part');
  const numbered = units.filter(({ kind }) => kind === 'chapter');
  const parentOf = new Map(sections.map(section => [section.id, section.parent_id]));
  const unitIds = new Set(units.map(unit => unit.id));
  const chapters = numbered.length ? numbered : units.filter(unit => !unit.parent_id || !unitIds.has(unit.parent_id));
  const members = new Map(chapters.map(chapter => [chapter.id, [] as string[]]));
  for (const unit of units) {
    if (members.has(unit.id)) continue;
    const seen = new Set([unit.id]);
    for (let parent = unit.parent_id; parent && !seen.has(parent); parent = parentOf.get(parent) ?? null) {
      const group = members.get(parent);
      if (group) { group.push(unit.id); break; }
      seen.add(parent);
    }
  }
  const written = new Set(layers.map(layer => `${layer.section_id}:${layer.layer}`));
  function completed(layer: ReaderGeneratedLayer) {
    return [...members].filter(([id, children]) => written.has(`${id}:${layer}`) ||
      (children.length > 0 && children.every(child => written.has(`${child}:${layer}`)))).length;
  }
  return { total: chapters.length, unit: numbered.length ? 'chapter' : 'section', explained: completed('explained'), crash: completed('crash') };
}

/** The Library reads saved Explained and Crash layers, including writes made in a chat. */
export function refreshClaudePreparation(client: QueryClient) {
  return client.invalidateQueries({ queryKey: ['reader-library'] });
}
