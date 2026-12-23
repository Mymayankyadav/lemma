import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {contrast} from '../../../scripts/brand/lemma-mark.mjs';
import {generateLineTokens} from '../../../scripts/v7/generate-line-tokens.mjs';

const source = JSON.parse(readFileSync('src/ui/v7/design-tokens.json', 'utf8'));
const {line} = source;
const role = (mode: 'day' | 'night', name: string): string => line[mode][name].$value;

describe('OS-L109 colours, sizes and typefaces', () => {
  it('writes the stylesheet from the one token file', () => {
    expect(readFileSync('src/styles/line-tokens.css', 'utf8')).toBe(generateLineTokens(source));
  });

  it('touches nothing unless the new look is on', () => {
    const css = generateLineTokens(source);
    for (const selectors of css.matchAll(/^([^\n{}/][^{}]*)\{/gm)) for (const one of selectors[1].split(',\n')) expect(one).toMatch(/^html\[data-v8\]\[data-v12\]\[data-line\]/);
  });

  it.each(['day', 'night'] as const)('%s keeps words readable (4.5:1) and controls visible (3:1)', mode => {
    for (const ground of ['ground', 'raised', 'tint']) for (const words of ['words', 'quiet']) expect(contrast(role(mode, words), role(mode, ground)), `${words} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    for (const ground of ['ground', 'raised']) expect(contrast(role(mode, 'edge'), role(mode, ground)), `edge on ${ground}`).toBeGreaterThanOrEqual(3);
    for (const name of ['needs', 'done', 'warn']) expect(contrast(role(mode, name), role(mode, 'ground')), name).toBeGreaterThanOrEqual(4.5);
    for (const words of ['bar-words', 'bar-quiet']) expect(contrast(role(mode, words), role(mode, 'bar')), words).toBeGreaterThanOrEqual(4.5);
    expect(contrast(role(mode, 'bar-mark'), role(mode, 'bar')), 'the mark on the bar').toBeGreaterThanOrEqual(3);
    expect(contrast(role(mode, 'on-primary'), role(mode, 'primary'))).toBeGreaterThanOrEqual(4.5);
    for (const field of ['lotus', 'marigold', 'leaf', 'sea', 'neel', 'hibiscus', 'brick', 'violet', 'mint']) expect(contrast(role(mode, 'on-' + field), role(mode, 'field-' + field)), field).toBeGreaterThanOrEqual(4.5);
    for (const tone of ['marigold', 'hibiscus', 'mint', 'violet', 'neel', 'sea', 'brick']) expect(contrast(role(mode, 'soft-on-' + tone), role(mode, 'soft-' + tone)), tone).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the bar readable in its other two colours', () => {
    const named = (name: string) => line.palette[name].$value;
    for (const words of ['white', 'sea-pale']) expect(contrast(named(words), named('sea'))).toBeGreaterThanOrEqual(4.5);
    for (const words of ['night-words', 'violet-words']) expect(contrast(named(words), named('violet-night'))).toBeGreaterThanOrEqual(4.5);
  });

  it('gives every v12 role of the older pages a role of the new look', () => {
    for (const target of Object.values(line.v12Roles)) expect(Object.keys(line.day)).toContain(target);
    for (const v12 of Object.values(source.v12.v8Roles)) expect(Object.keys(line.v12Roles)).toContain(v12);
    expect(Object.keys(line.night)).toEqual(Object.keys(line.day));
  });

  it('serves the typefaces itself, with their licences', () => {
    const css = readFileSync('public/fonts/line/fonts.css', 'utf8');
    const files = [...css.matchAll(/url\(([^)]+)\)/g)].map(match => match[1]);
    expect(files).toHaveLength(4);
    for (const file of files) {
      expect(file).toMatch(/^\/lemma\/fonts\/line\/[\w-]+\.woff2$/);
      expect(readFileSync('public' + file.slice('/lemma'.length)).subarray(0, 4).toString()).toBe('wOF2');
    }
    for (const name of ['aneklatin', 'stixtwotext', 'notosansmath']) expect(readFileSync(`public/fonts/line/${name}-OFL.txt`, 'utf8')).toContain('SIL Open Font License');
  });
});
