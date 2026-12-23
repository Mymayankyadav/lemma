import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {linePlaceFor, LINE_PLACES} from '../../../src/app/line/places';

const routes = {
  Today: ['/', '/calendar', '/tasks', '/week', '/insights', '/proposals', '/proposals/:id', '/more',
    '/more/availability/:feature', '/sign-in', '/today/close'],
  Tutor: ['/study', '/projects', '/projects/new', '/p/:slug', '/p/:slug/cp/:code', '/s/:slug/:n', '/review', '/review/run',
    '/review/done', '/cards', '/cards/:no', '/atlas', '/practice', '/read', '/pad', '/log', '/more/availability/reader'],
  Life: ['/life', '/life/activity', '/life/mail', '/life/money', '/life/weekly', '/life/memory', '/money', '/settings',
    '/connections', '/kit', '/goals', '/goals/new', '/more/notebook', '/insights/life', '/more/availability/money'],
  Web: ['/browser', '/life/web', '/life/browser'],
};

describe('the four places', () => {
  it('covers every route declared by the app', () => {
    const source = readFileSync('src/app/routes.tsx', 'utf8');
    for (const [, path] of source.matchAll(/lazyRoute\(['"]([^'"]+)['"]/g)) {
      expect(Object.values(routes).flat(), path).toContain(path);
    }
  });
  for (const [place, paths] of Object.entries(routes)) it('marks ' + place + ' on its pages', () => {
    for (const path of paths) expect(LINE_PLACES[linePlaceFor(path)].label, path).toBe(place);
  });
  it('matches segment boundaries and preserves paths with a query or hash', () => {
    expect(linePlaceFor('/goals?view=week')).toBe(2);
    expect(linePlaceFor('/log#session')).toBe(1);
    expect(linePlaceFor('/logbook')).toBe(0);
    expect(linePlaceFor('/insights/lifestyle')).toBe(0);
  });
});
