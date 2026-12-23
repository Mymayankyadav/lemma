import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {diamond, rect, row, spiral, weave} from '../../../src/ui/line/engine';

// The design's own drawings (Design files/pages of the redesign): the day with 4 of 13 and the step chain with 2 of 4.
const design = JSON.parse(readFileSync('tests/unit/line/design-lines.json', 'utf8')) as Record<string, {unit: number; cx: number; cy: number; done: number; shape: string; path: string}>;

describe('OS-L109 the line', () => {
  it.each(Array.from({length: 60}, (_, i) => i + 1))('is one closed line around %i dots, in a row and in the shape of the day', count => {
    for (const dots of [row(count), spiral(count)]) {
      const {paths} = weave(dots, {unit: 40});
      expect(paths).toHaveLength(1);
      expect(paths[0].match(/M/g)).toHaveLength(1);
      expect(paths[0].endsWith('Z')).toBe(true);
      expect(paths[0]).not.toMatch(/NaN|undefined/);
    }
  });

  it.each(Object.entries(design))('draws the same path as the design: %s', (_name, line) => {
    const dots = line.shape === 'row' ? row(line.done) : spiral(line.done);
    expect(weave(dots, {unit: line.unit, cx: line.cx, cy: line.cy}).paths).toEqual([line.path]);
  });

  it('fills the day from the middle out and keeps every dot on its own place', () => {
    expect(spiral(5)).toEqual([[0, 0], [0, -1], [1, 0], [0, 1], [-1, 0]]);
    const keys = spiral(60).map(String);
    expect(new Set(keys).size).toBe(60);
    expect(new Set(spiral(13).map(String))).toEqual(new Set(diamond(2).map(String)));
    expect(rect(3, 1)).toEqual([[-1, 0], [0, 0], [1, 0]]);
    expect(row(5, 2)).toEqual([[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]]);
  });
});
