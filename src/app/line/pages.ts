import type {ComponentType} from 'react';
import {lineOn} from '../../ui/line/flag';
import {createLazyModule, lazyFromModule} from '../lazyModule';
import type {LinePages} from './registry';
import {pages as home} from '../../features/home/line';
import {pages as calendar} from '../../features/calendar/line';
import {pages as tasks} from '../../features/tasks/line';
import {pages as goals} from '../../features/goals/line';
import {pages as inbox} from '../../features/inbox/line';
import {pages as tutor} from '../../features/tutor/line';
import {pages as study} from '../../features/study/line';
import {pages as cards} from '../../features/cards/line';
import {pages as reader} from '../../features/reader/line';
import {pages as atlas} from '../../features/atlas/line';
import {pages as life} from '../../features/life/line';
import {pages as mail} from '../../features/mail/line';
import {pages as money} from '../../features/money/line';
import {pages as workflows} from '../../features/workflows/line';
import {pages as widgets} from '../../features/widgets/line';
import {pages as settings} from '../../features/settings/line';
import {pages as search} from '../../features/search/line';

/** Every area once. An area only edits its own `src/features/<area>/line` folder. */
export const LINE_AREAS: Readonly<Record<string, LinePages>> = {home, calendar, tasks, goals, inbox, tutor, study, cards, reader, atlas, life, mail,
  money, workflows, widgets, settings, search};

export type LinePage = {key: string; query: [string, string][]; Page: ComponentType; chunk: ReturnType<typeof createLazyModule<{default: ComponentType}>>};

/** The areas' maps by route, the most precise section first. Pure, so the unit test can hold it to the real routes. */
export function indexPages(areas: Readonly<Record<string, LinePages>>): Map<string, LinePage[]> {
  const byRoute = new Map<string, LinePage[]>();
  for (const pages of Object.values(areas)) for (const [key, load] of Object.entries(pages)) {
    const [route, search = ''] = key.split('?');
    const chunk = createLazyModule(load);
    const page = {key, query: [...new URLSearchParams(search)] as [string, string][], Page: lazyFromModule(chunk.read), chunk};
    byRoute.set(route, [...(byRoute.get(route) ?? []), page].sort((a, b) => b.query.length - a.query.length));
  }
  return byRoute;
}
const index = indexPages(LINE_AREAS);

/** The new page for a route as written in routes.tsx, or undefined: the old page then stays. */
export function linePageFor(route: string, search: string, pages = index): LinePage | undefined {
  if (!lineOn()) return undefined;
  const params = new URLSearchParams(search);
  return pages.get(route)?.find(page => page.query.every(([name, value]) => params.get(name) === value));
}
