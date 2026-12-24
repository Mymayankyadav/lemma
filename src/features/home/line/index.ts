import type {LinePages} from '../../../app/line/registry';

/** OS-L109 · this area's pages in the new look: route (as in src/app/routes.tsx) → `() => import('./Page')`. */
export const pages: LinePages = {
  '/': () => import('./Today'),
  '/?view=thing': () => import('./Thing'),
  '/?view=aim': () => import('./Aim'),
  '/?view=morning': () => import('./Morning'),
  '/?view=list': () => import('./DayList'),
  '/today/close': () => import('./Close'),
  '/?view=quiet': () => import('./Quiet'),
  '/mindful': () => import('./Quiet'),
  '/week': () => import('./WeekPage'),
};
