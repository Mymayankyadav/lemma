import {readFileSync, readdirSync} from 'node:fs';
import {afterEach, describe, expect, it} from 'vitest';
import {contrast} from '../../../scripts/brand/lemma-mark.mjs';
import {TIER_LIMITS, trailingFor} from '../../../src/ui/v12/AppBar';
import {SCENE_FOR, V12_SCENES, applyShowArtwork, chooseShowArtwork, readShowArtwork, sceneUrl} from '../../../src/ui/v12/Artwork';
import {v12CurrentHub, v12NavigationFor, v12SectionSelected, type V12Destination} from '../../../src/app/v12/Navigation';
import {v12HubName} from '../../../src/app/v7/PageHeaders';

const tokens = JSON.parse(readFileSync('src/ui/v7/design-tokens.json', 'utf8')).v12;
const value = (token: unknown) => typeof token === 'object' && token ? (token as {$value: string}).$value : token as string;

describe('V12 colour table', () => {
  it.each(['day', 'night'])('%s keeps text, controls and the accent readable', mode => {
    const role = (name: string) => value(tokens[mode][name]);
    for (const surface of ['page', 'surface', 'sunken']) {
      for (const text of ['text', 'muted', 'tertiary']) expect(contrast(role(text), role(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      for (const edge of ['control-border', 'focus', 'accent']) expect(contrast(role(edge), role(surface)), `${edge} on ${surface}`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(role('on-accent'), role('accent')), 'filled button label').toBeGreaterThanOrEqual(4.5);
    expect(contrast(role('accent-ink'), role('accent-soft')), 'current chip and tab text').toBeGreaterThanOrEqual(4.5);
    expect(contrast(role('mark-ink'), role('mark-tile')), 'mark on its tile').toBeGreaterThanOrEqual(3);
  });

  it('uses the spec accents', () => {
    expect([value(tokens.day.page), value(tokens.day.accent), value(tokens.day['accent-soft']), value(tokens.day['accent-ink'])])
      .toEqual(['#FAF9F5', '#A8476D', '#F3E4E8', '#7E3150']);
    expect([value(tokens.night.page), value(tokens.night.accent), value(tokens.night['on-accent'])]).toEqual(['#262624', '#D885A2', '#141413']);
  });
});

describe('V12 app bar tiers', () => {
  it('limits trailing controls per tier, the More menu counting as one', () => {
    expect(TIER_LIMITS).toEqual({hub: 3, detail: 2, focus: 1, sheet: 0});
    expect(trailingFor('hub', 2, 2, true)).toEqual({actions: 0, trailing: 2, menu: true});
    expect(trailingFor('detail', 3, 0, true)).toEqual({actions: 1, trailing: 0, menu: true});
    expect(trailingFor('detail', 3, 0, false)).toEqual({actions: 2, trailing: 0, menu: false});
    expect(trailingFor('focus', 2, 1, false)).toEqual({actions: 0, trailing: 1, menu: false});
    expect(trailingFor('sheet', 2, 2, true)).toEqual({actions: 0, trailing: 0, menu: false});
  });

  it('names the hub, never the section', () => {
    expect(['/', '/projects', '/cards', '/atlas', '/review', '/calendar', '/tasks', '/life', '/money/spend', '/insights', '/settings']
      .map(v12HubName)).toEqual(['Today', 'Study', 'Study', 'Study', 'Study', 'Calendar', 'Calendar', 'Life', 'Life', 'Progress', undefined]);
  });
});

describe('V12 navigation', () => {
  const at = (prefix: string) => (path: string) => path === prefix || path.startsWith(prefix + '/');
  const destinations: V12Destination[] = [
    {to: '/', label: 'Today', match: path => path === '/'},
    {to: '/review', label: 'Study', match: at('/review')},
    {to: '/calendar', label: 'Calendar', match: at('/calendar')},
    {to: '/life', label: 'Life', match: path => at('/life')(path) || at('/money')(path)},
    {to: '/insights', label: 'Progress', match: at('/insights')},
  ];

  it('marks one current hub, including screens that open from a hub', () => {
    // Frames: Inbox and The week sit under Study; More and its Notebook under Today; Life stats under Progress.
    expect(['/', '/calendar/week', '/money/spend', '/proposals', '/browser', '/more', '/settings']
      .map(path => v12CurrentHub(path, destinations))).toEqual([0, 2, 3, 1, 3, 0, -1]);
    expect(['/week', '/more/notebook', '/insights/life', '/insights', '/goals', '/mindful', '/nowhere/at/all']
      .map(path => v12CurrentHub(path, destinations))).toEqual([1, 0, 4, 4, 4, 3, 0]);
  });

  it('treats Connections and the component kit as Settings pages', () => {
    for (const path of ['/connections', '/kit']) {
      expect(v12CurrentHub(path, destinations)).toBe(-1);
      expect(v12NavigationFor(path, false)).toBe('hidden');
      expect(v12NavigationFor(path, true)).toBe('shown');
    }
  });

  it('marks Study current over the Reader library (frame reader-library)', () => {
    expect(v12CurrentHub('/read', destinations)).toBe(1);
    expect(v12CurrentHub('/study', destinations)).toBe(1);
    expect(v12CurrentHub('/more/availability/reader', destinations)).toBe(1);
    expect(v12CurrentHub('/more/availability/money', destinations)).toBe(3);
  });

  it('shows the bar over the Reader library but not over a book', () => {
    expect(v12NavigationFor('/read', false)).toBe('shown');
    expect(v12NavigationFor('/read/abc', false)).toBe('hidden');
  });

  it('hides the phone bar in Settings, the Reader and Pad, and the rail in the Reader and Pad', () => {
    expect(v12NavigationFor('/settings/appearance', false)).toBe('hidden');
    expect(v12NavigationFor('/settings/appearance', true)).toBe('shown');
    for (const wide of [false, true]) {
      expect(v12NavigationFor('/read/abc', wide)).toBe('hidden');
      expect(v12NavigationFor('/pad', wide)).toBe('hidden');
      expect(v12NavigationFor('/money', wide)).toBe('shown');
    }
  });
});

describe('V12 artwork', () => {
  afterEach(() => {localStorage.clear(); chooseShowArtwork(true); localStorage.clear();});

  it('ships every catalogue scene it uses, and only scenes', () => {
    const shipped = readdirSync('public/artwork/v12').filter(name => name.endsWith('.svg')).map(name => name.slice(0, -4)).sort();
    expect(shipped).toEqual([...V12_SCENES].sort());
    for (const scene of Object.values(SCENE_FOR)) expect(V12_SCENES).toContain(scene);
    for (const scene of V12_SCENES) {
      const svg = readFileSync(`public/artwork/v12/${scene}.svg`, 'utf8');
      expect(svg, scene).not.toMatch(/<script|javascript:|xlink:href="http|href="http|<foreignObject/i);
      expect(sceneUrl(scene)).toMatch(new RegExp(`artwork/v12/${scene}\\.svg$`));
    }
  });

  it('ships a manifest with the ID, title, alt text and category of every shipped scene', () => {
    const manifest = JSON.parse(readFileSync('public/artwork/v12/manifest.json', 'utf8')) as Array<Record<string, string>>;
    expect(manifest.map(entry => entry.id)).toEqual([...V12_SCENES].sort());
    for (const entry of manifest) {
      expect(Object.keys(entry).sort(), entry.id).toEqual(['alt', 'category', 'id', 'title']);
      for (const field of ['title', 'alt', 'category']) expect(entry[field].trim().length, `${entry.id} ${field}`).toBeGreaterThan(0);
    }
  });

  it('keeps Show artwork on by default and remembers turning it off', () => {
    expect(readShowArtwork()).toBe(true);
    chooseShowArtwork(false);
    expect(readShowArtwork()).toBe(false);
    expect(localStorage.getItem('lemma.v12.show-artwork')).toBe('0');
    expect(document.documentElement.hasAttribute('data-v12-artwork-off')).toBe(true);
    chooseShowArtwork(true);
    expect(document.documentElement.hasAttribute('data-v12-artwork-off')).toBe(false);
    applyShowArtwork(false);
    expect(document.documentElement.hasAttribute('data-v12-artwork-off')).toBe(true);
    applyShowArtwork(true);
  });
});

 test('rail selection survives section filters without selecting another section',()=>{
  expect(v12SectionSelected('/insights?tab=learning','/insights','?range=30&tab=learning')).toBe(true);
  expect(v12SectionSelected('/insights?tab=learning','/insights','?range=30')).toBe(false);
  expect(v12SectionSelected('/life/mail','/life/mail','?filter=important')).toBe(true);
 });
