import {kitSubject} from '../../features/atlas/v7/model';
import type {Subject} from '../v7/Subject';

const fields = {
  Analysis: 'neel', Algebra: 'brick', Topology: 'sea', 'Number theory': 'ochre',
  Geometry: 'peacock', Logic: 'slate', Probability: 'plum', Combinatorics: 'moss', Other: 'raised',
} as const satisfies Record<Subject, string>;

export type SubjectColour = typeof fields[Subject];

export function subjectClass(name: string): SubjectColour {
  return fields[kitSubject(name)];
}

/** A missing subject denotes a personal item. An unfamiliar subject is still study. */
export function subjectColours(name: string | null | undefined) {
  if (!name) return {
    field: 'stone-block', words: 'words', quiet: 'quiet', pale: 'tint', ring: 'words', chart: 'chart-grey', edge: 'grey-edge',
  } as const;
  const field = subjectClass(name);
  if (field === 'raised') return {
    field, words: 'white', quiet: 'raised-quiet', pale: 'tint', ring: 'words', chart: 'chart-stone', edge: 'outline',
  } as const;
  return {
    field, words: 'white', quiet: field + '-quiet', pale: field + '-pale', ring: field + '-words',
    chart: 'chart-' + field, edge: field + '-edge',
  } as const;
}
