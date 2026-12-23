import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {contrast} from '../../../scripts/brand/lemma-mark.mjs';
import {generateLineTokens} from '../../../scripts/v7/generate-line-tokens.mjs';
import {BAR_ASSISTANTS} from '../../../src/ui/line/Bar';

const source = JSON.parse(readFileSync('src/ui/v7/design-tokens.json', 'utf8'));
const table = JSON.parse(readFileSync('src/styles/line-colours.json', 'utf8'));
const {line} = source;
const all: Record<string, string[]> = {...table.fills, ...table.words, ...table.lines};
const role = (mode: 'day' | 'night', name: string): string => all[name][mode === 'day' ? 0 : 1];
const generate = () => generateLineTokens(source, table);

describe('OS-L109 colours, sizes and typefaces', () => {
  it('writes the stylesheet from the one colour table and the one token file', () => {
    expect(readFileSync('src/styles/line-tokens.css', 'utf8')).toBe(generate());
  });

  it('gives every name of the table its day and its night colour', () => {
    const css = readFileSync('src/styles/line-tokens.css', 'utf8');
    const block = (selector: string) => css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)));
    const day = block('html[data-v8][data-v12][data-line]:not([data-colour-theme]):not([data-theme="graph-night"])');
    const night = block('html[data-v8][data-v12][data-line]:not([data-colour-theme])[data-theme="graph-night"]');
    for (const [name, [light, dark]] of Object.entries(all)) {
      if (name === 'scrim') continue;
      expect(day, name).toContain(`  --ln-${name}: ${light};\n`);
      expect(night, name).toContain(`  --ln-${name}: ${dark};\n`);
    }
    for (const [app, parts] of Object.entries(table.assistants as Record<string, Record<string, string | string[]>>)) {
      expect(BAR_ASSISTANTS[app as keyof typeof BAR_ASSISTANTS]).toBe(parts.name);
      for (const [part, pair] of Object.entries(parts)) if (part !== 'name') {
        expect(day).toContain(`  --ln-assistant-${app}-${part}: ${pair[0]};\n`);
        expect(night).toContain(`  --ln-assistant-${app}-${part}: ${pair[1]};\n`);
      }
    }
    expect(Object.keys(BAR_ASSISTANTS)).toEqual(Object.keys(table.assistants));
  });

  it('touches nothing unless the new look is on', () => {
    for (const selectors of generate().matchAll(/^([^\n{}/][^{}]*)\{/gm)) for (const one of selectors[1].split(',\n')) expect(one).toMatch(/^html\[data-v8\]\[data-v12\]\[data-line\]/);
  });

  it('names no colour that the table does not have', () => {
    const made = new Set([...generate().matchAll(/^  (--ln-[\w-]+):/gm)].map(match => match[1]));
    const own = ['--ln-here', '--ln-rest', '--ln-step', '--ln-steps-colour', '--ln-steps-rest', '--ln-tone', '--ln-tone-words', '--ln-tone-hint', '--ln-tone-mark', '--ln-bar-part', '--ln-bar-part-r', '--ln-bar-gap', '--ln-bar-edge-space', '--ln-bar-quiet'];
    const used = ['src/ui/line/line.css', 'src/app/line/frame.css'].flatMap(file => [...readFileSync(file, 'utf8').matchAll(/var\((--ln-[\w-]+)/g)].map(match => match[1]));
    expect(used.filter(name => !made.has(name) && !own.includes(name))).toEqual([]);
    for (const name of [...Object.values(line.v12Roles), ...Object.values(line.v7Roles), ...Object.keys(line.themes)] as string[]) expect(Object.keys(all)).toContain(name);
    for (const v12 of Object.values(source.v12.v8Roles) as string[]) expect(Object.keys(line.v12Roles)).toContain(v12);
  });

  it.each(['day', 'night'] as const)('%s keeps words readable (4.5:1) and controls visible (3:1)', mode => {
    const read = (words: string, ground: string) => expect(contrast(role(mode, words), role(mode, ground)), `${words} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    for (const ground of ['ground', 'sheet', 'tint']) for (const words of ['words', 'quiet']) read(words, ground);
    for (const words of ['alarm-words', 'leaf-words', 'brick-words']) read(words, 'ground');
    for (const words of ['bar-words', 'bar-hint']) read(words, 'bar');
    for (const words of ['bubble-words', 'bubble-hint']) read(words, 'bubble');
    for (const words of ['private-words', 'private-mark']) read(words, 'private-bar');
    read('button-words', 'button');
    read('button-words', 'field-button');
    read('words', 'lotus');
    read('claude-words', 'claude');
    read('mint-words', 'mint');
    for (const field of ['leaf', 'sea', 'neel', 'hibiscus', 'brick', 'violet']) read('white', field);
    for (const [words, ground] of [['words', 'marigold-pale'], ['alarm-words', 'hibiscus-pale'], ['violet-words', 'violet-pale'], ['neel-words', 'neel-pale'], ['sea-words', 'sea-pale']]) read(words, ground);
    for (const [mark, ground] of [['bar-mark', 'bar'], ['outline', 'ground'], ['outline', 'sheet'], ['field-edge', 'ground']]) expect(contrast(role(mode, mark), role(mode, ground)), `${mark} on ${ground}`).toBeGreaterThanOrEqual(3);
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
