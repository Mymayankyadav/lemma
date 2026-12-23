import {readFileSync} from 'node:fs';
import {afterEach, describe, expect, it} from 'vitest';
import {setChosenSubjects} from '../../../src/features/atlas/v7/model';
import {subjectClass, subjectColours} from '../../../src/ui/line/subjects';

const names = ['Analysis', 'Algebra', 'Topology', 'Number theory', 'Geometry', 'Logic', 'Probability', 'Combinatorics'];
const table = JSON.parse(readFileSync('src/styles/line-colours.json', 'utf8'));
const colours = {...table.fills, ...table.words, ...table.lines};

describe('subject colours', () => {
  afterEach(() => setChosenSubjects(new Map()));

  it('uses the same subjects as Settings and keeps each family distinct', () => {
    expect(names.map(subjectClass)).toEqual(['neel', 'brick', 'sea', 'ochre', 'peacock', 'slate', 'plum', 'moss']);
    expect(subjectClass('Linear Algebra')).toBe('brick');
    expect(subjectClass('Real Analysis')).toBe('neel');
    setChosenSubjects(new Map([['Real Analysis', 'Geometry']]));
    expect(subjectColours('real analysis')).toMatchObject({field: 'peacock', chart: 'chart-peacock', edge: 'peacock-edge'});
  });

  it('keeps non-study items distinct from subjects outside the eight families', () => {
    expect(subjectColours(null)).toMatchObject({field: 'stone-block', chart: 'chart-grey', edge: 'grey-edge'});
    expect(subjectColours('History')).toMatchObject({field: 'raised', chart: 'chart-stone', edge: 'outline'});
  });

  it('uses one token per colour across every surface', () => {
    expect(Object.keys(colours)).toHaveLength([table.fills, table.words, table.lines].flatMap(Object.keys).length);
    expect(colours).not.toHaveProperty('chart-neel-hatch');
    for (const name of [...names, 'History', null]) {
      for (const token of Object.values(subjectColours(name))) expect(colours[token], token).toHaveLength(4);
    }
  });
});
