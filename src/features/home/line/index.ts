import type {LinePages} from '../../../app/line/registry';

/** OS-L109 · this area's pages in the new look: route (as in src/app/routes.tsx) → `() => import('./Page')`. */
export const pages: LinePages = {
  '/': () => import('./Today'),
  '/?view=thing': () => import('./Thing'),
  '/?view=list': () => import('./DayList'),
};
