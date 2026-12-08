import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {existsSync} from 'node:fs';
import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {groundForRoute,useV8RouteGround,v8GroundForRoute} from '../../../src/ui/v7/grounds';
import {applyPaper,chooseMutedBackground,readMutedBackground,readPaper,readSky} from '../../../src/ui/v7/paper';

const root = document.documentElement;
const setFlag = (on: boolean) => history.replaceState(null, '', '?flags=' + (on ? 'v8Look' : '-v8Look'));
const paperKey = 'lemma.v7.paper', skyKey = 'lemma.v7.sky';
const mutedKey = 'lemma.v8.muted-background';

beforeEach(() => {setFlag(true); root.dataset.theme = 'graph';});
afterEach(() => {
  history.replaceState(null, '', '/');
  localStorage.clear();
  for (const name of ['data-theme', 'data-v8-muted', 'data-v7-paper', 'data-v7-sky']) root.removeAttribute(name);
});

describe('v8 muted background', () => {
  it.each([
    [paperKey, 'graph'], [paperKey, 'dot'], [paperKey, 'ruled'],
    [skyKey, 'graph'], [skyKey, 'stars'],
  ])('migrates stored %s=%s to Quiet grounds', (key, value) => {
    localStorage.setItem(key, value);
    expect(readPaper()).toBe('grounds');
    expect(readSky()).toBe('grounds');
    applyPaper();
    expect(root.hasAttribute('data-v8-muted')).toBe(true);
    expect(root.dataset.v7Paper).toBe('plain');
    expect(root.dataset.v7Sky).toBe('clear');
    expect(localStorage.getItem(mutedKey)).toBe('1');
    expect(localStorage.getItem(key)).toBe(value);
  });

  it('migrates the active theme once and applies new choices immediately', () => {
    root.dataset.theme = 'graph-night';
    localStorage.setItem(paperKey, 'dot');
    localStorage.setItem(skyKey, 'clear');
    applyPaper();
    expect(readMutedBackground()).toBe(false);
    root.dataset.theme = 'graph';
    applyPaper();
    expect(root.hasAttribute('data-v8-muted')).toBe(false);
    expect(readPaper()).toBe('plain');
    expect(readSky()).toBe('clear');

    chooseMutedBackground(true);
    expect(root.hasAttribute('data-v8-muted')).toBe(true);
    expect(localStorage.getItem(mutedKey)).toBe('1');
    chooseMutedBackground(false);
    expect(root.hasAttribute('data-v8-muted')).toBe(false);
    expect(localStorage.getItem(mutedKey)).toBe('0');

    setFlag(false);
    applyPaper();
    expect(readPaper()).toBe('dot');
    expect(readSky()).toBe('clear');
    expect(root.dataset.v7Paper).toBe('dot');
    expect(root.dataset.v7Sky).toBe('clear');
    expect(root.hasAttribute('data-v8-muted')).toBe(false);
  });

  it('keeps the old appearance when the v8 flag is off', () => {
    setFlag(false);
    localStorage.setItem(paperKey, 'ruled');
    localStorage.setItem(skyKey, 'stars');
    applyPaper();
    expect(root.dataset.v7Paper).toBe('ruled');
    expect(root.dataset.v7Sky).toBe('stars');
    expect(root.hasAttribute('data-v8-muted')).toBe(false);
    expect(localStorage.getItem(mutedKey)).toBeNull();
  });
});

describe('v8 area grounds', () => {
  it.each([
    ['/money', '', 'coin-stack'], ['/money/spend', '', 'receipt-ribbon'],
    ['/money/invest', '', 'terraced-field'], ['/money/decisions', '', 'waymark'],
    ['/money/forecast', '', 'cedar-braid'], ['/read', '', 'fore-edge'],
    ['/read/a-book/1.2', '', 'fore-edge'], ['/p/real-analysis', '?tab=sources', 'chamber-sequence'],
    ['/life', '', 'first-terrace'], ['/life/activity', '', 'contour-cairn'],
    ['/life/phone-data', '', 'contour-cairn'], ['/life/weekly', '', 'tidal-almanac'],
    ['/life/mail', '', 'counterprint'], ['/life/memory', '', 'counterprint'],
    ['/settings', '?section=appearance', 'bindery-press'], ['/sign-in', '', 'span-study'],
    ['/oauth/consent/', '', 'span-study'], ['/kit', '', 'bindery-press'],
  ])('picks %s%s ground', (path, search, expected) => {
    expect(v8GroundForRoute(path, search)).toBe(expected);
  });

  it('updates the visual route and resolves all four packed variants without altering v7', () => {
    expect(groundForRoute('/sign-in')).toBe('courtyard-threshold');
    expect(groundForRoute('/read')).toBeUndefined();
    const host = document.createElement('div');
    const component = createRoot(host);
    function Route({path, enabled}: {path: string; enabled: boolean}) {
      useV8RouteGround(path, '', enabled);
      return null;
    }

    try {
      flushSync(() => component.render(<Route path="/read" enabled={false}/>));
      expect(root.dataset.v8Ground).toBeUndefined();
      flushSync(() => component.render(<Route path="/read" enabled/>));
      expect(root.dataset.v8Ground).toBe('fore-edge');
      for (const tone of ['light', 'dark']) for (const shape of ['wide', 'portrait']) {
        const path = `grounds/study/fore-edge/${shape}-${tone}.svg`;
        expect(root.style.getPropertyValue(`--v8-ground-${tone}-${shape}`)).toContain(path);
        expect(existsSync('public/' + path)).toBe(true);
      }
      flushSync(() => component.render(<Route path="/life/mail" enabled/>));
      expect(root.dataset.v8Ground).toBe('counterprint');
      flushSync(() => component.render(<Route path="/life/mail" enabled={false}/>));
      expect(root.dataset.v8Ground).toBeUndefined();
      expect(root.style.getPropertyValue('--v8-ground-light-portrait')).toBe('');
    } finally {
      component.unmount();
    }
  });
});
