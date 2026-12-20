import {useEffect, useRef} from 'react';
import {Navigate, useLocation, useNavigate, type RouteObject} from 'react-router';
import {isFlagOn} from '../flags';
import {createLazyModule} from './lazyModule';
import {lazyRoute} from './lazyRoute';
import {useSurfaceBeta} from './surfaceBeta';
import {v7Modules} from './v7/routeScreens';
import {v8WorkspaceNavigationEnabled} from './v7/routeKinds';
import {libraryChunk} from './v7/libraryChunk';
import {moneyRoutes} from '../features/money/routes';
import {readerRoutes} from '../features/reader/read/routes';
import {observeRevocationSession} from '../features/security/revocationSession';
import {bootSettingsAppearance} from '../features/settings/v8/appearancePreferences';
// N150 (bug #1375): keeps an E pressed on the Inbox before its code has loaded.
import '../features/proposals/v7/inboxEarlyKeys';

// OS-L56: hydrate device accessibility and paired day/night palettes before a
// destination paints. The initializer is inert while v8Look is disabled.
bootSettingsAppearance();
observeRevocationSession();

const v7=isFlagOn('v7Shell');
const split=v7&&isFlagOn('v7Room');
const prepareLibrary=(screen:'paths'|'path'|'cards'|'card')=>split
 ?()=>Promise.all([libraryChunk.read(),v7Modules[screen].read()])
 :undefined;
const preparePaths=prepareLibrary('paths'),preparePath=prepareLibrary('path');
const prepareCards=prepareLibrary('cards'),prepareCard=prepareLibrary('card');
const notFound=createLazyModule(()=>import('./v7/NotFoundV7'));
function withBrowserSection(legacy:RouteObject):RouteObject{
 const Browser=legacy.Component!;
 return {...legacy,Component(){
  useSurfaceBeta();
  const {search}=useLocation();
  if(v8WorkspaceNavigationEnabled()&&new URLSearchParams(search).has('section'))return <Navigate to={'/browser'+search} replace/>;
  return <Browser/>;
 }};
}

function withV8Navigation(fallback:RouteObject, chunk:Parameters<typeof lazyRoute>[1]):RouteObject{
 const updated=lazyRoute(fallback.path!,chunk);
 const pick=()=>v8WorkspaceNavigationEnabled()?updated:fallback;
 return {...fallback,
  Component(){
   useSurfaceBeta();
   const Screen=pick().Component!;
   return <Screen/>;
  },
  loader(args){
   const load=pick().loader;
   return typeof load==='function'?load(args):null;
  },
 };
}

const searchShortcut = 'lemmaBar';

/** Consume an Android Search Lemma launch after the shell has installed its search listener. */
export function useLemmaBarShortcut(): void {
 const location = useLocation(), navigate = useNavigate();
 const pending = useRef<{key: string; query: string; search: string; hash: string} | undefined>(undefined);
 const enabled = isFlagOn('universalSearch');
 useEffect(() => {
  if (!enabled || location.pathname !== '/') {
   pending.current = undefined;
   return;
  }
  const routeParams = new URLSearchParams(location.search);
  const routeQuery = routeParams.get(searchShortcut);
  const address = new URL(window.location.href);
  const pageQuery = address.searchParams.get(searchShortcut);
  if (pageQuery !== null) {
   address.searchParams.delete(searchShortcut);
   window.history.replaceState(window.history.state, '', address);
  }
  if (routeQuery !== null) {
   if (pending.current?.key === location.key && pending.current.query === routeQuery) return;
   routeParams.delete(searchShortcut);
   const queryString = routeParams.toString();
   const search = queryString ? `?${queryString}` : '';
   pending.current = {key: location.key, query: routeQuery, search, hash: location.hash};
   // Wait for the replaced router entry. The shell restores its overlay state on navigation.
   void navigate({pathname: '/', search, hash: location.hash}, {replace: true, state: location.state});
   return;
  }
  const launch = pending.current;
  pending.current = undefined;
  const routeReplaced = launch && launch.key !== location.key && launch.search === location.search && launch.hash === location.hash;
  const query = pageQuery ?? (routeReplaced ? launch.query : null);
  if (query !== null) window.dispatchEvent(new CustomEvent('v7:search', {detail: {query}}));
 }, [enabled, location, navigate]);
}

/** The canonical route inventory from design.md §6. */
export const screenRoutes=[
 lazyRoute('/',v7?v7Modules.today:createLazyModule(()=>import('../features/home/Page'))),
 lazyRoute('/study',v7Modules.study),
 lazyRoute('/projects',v7?v7Modules.paths:createLazyModule(()=>import('../features/projects/Page')),preparePath),
 lazyRoute('/projects/new',v7?v7Modules.paths:createLazyModule(()=>import('../features/new-project/Page')),preparePath),
 lazyRoute('/p/:slug',v7?v7Modules.path:createLazyModule(()=>import('../features/project/Page')),preparePaths),
 lazyRoute('/p/:slug/cp/:code',v7?v7Modules.checkpoint:createLazyModule(()=>import('../features/checkpoint/Page'))),
 lazyRoute('/s/:slug/:n',v7?v7Modules.session:createLazyModule(()=>import('../features/session/Page'))),
 lazyRoute('/proposals',v7?v7Modules.inbox:createLazyModule(()=>import('../features/proposals/Page'))),
 lazyRoute('/proposals/:id',v7?v7Modules.proposal:createLazyModule(()=>import('../features/plan-proposal/Page'))),
 lazyRoute('/review',v7?v7Modules.review:createLazyModule(()=>import('../features/review/Page'))),
 lazyRoute('/review/run',createLazyModule(()=>import('../features/review-run/Page')),v7?v7Modules.reviewRun.read:undefined),
 lazyRoute('/review/done',v7?v7Modules.reviewDone:createLazyModule(()=>import('../features/review-done/Page'))),
 lazyRoute('/cards',v7?v7Modules.cards:createLazyModule(()=>import('../features/cards/Page')),prepareCard),
 lazyRoute('/cards/:no',v7?v7Modules.card:createLazyModule(()=>import('../features/card/Page')),prepareCards),
 lazyRoute('/atlas',v7?v7Modules.atlas:createLazyModule(()=>import('../features/atlas/Page'))),
 lazyRoute('/insights',v7?v7Modules.progress:createLazyModule(()=>import('../features/insights/Page'))),
 lazyRoute('/settings',v7?v7Modules.settings:createLazyModule(()=>import('../features/settings/Page'))),
 // The router is created once. The alias and its fallback follow the current Beta preference.
 {...lazyRoute('/connections',createLazyModule(()=>import('../features/security/ConnectionsPage'))),
  handle:{get notFound(){return !isFlagOn('v8Look');}}},
 lazyRoute('/sign-in',v7?v7Modules.signIn:createLazyModule(()=>import('../features/sign-in/Page'))),
 lazyRoute('/kit',v7?v7Modules.kit:createLazyModule(()=>import('../features/kit/Page'))),
 ...moneyRoutes(),
 lazyRoute('/life',createLazyModule(()=>import('../features/life/Page'))),
 lazyRoute('/life/activity',createLazyModule(()=>import('../features/life/Page'))),
 lazyRoute('/life/mail',createLazyModule(()=>import('../features/life/Mail'))),
 lazyRoute('/life/money',createLazyModule(()=>import('../features/life/Page'))),
 withBrowserSection(lazyRoute('/life/browser',createLazyModule(()=>import('../features/life/NavigationPages').then(module=>({default:module.BrowserPage}))))),
 withV8Navigation(lazyRoute('/more',createLazyModule(()=>import('../features/life/NavigationPages').then(module=>({default:module.MorePage})))),v7Modules.more),
 // Like the Reader library, this route uses AppShell's v7 fallback classification.
 ...(v7?[{...withV8Navigation(lazyRoute('/browser',notFound),v7Modules.browser),handle:{notFound:true}}]:[]),
 ...(v7?[{...withV8Navigation(lazyRoute('/more/notebook',notFound),v7Modules.notebook),handle:{notFound:true}}]:[]),
 ...(v7?[{...withV8Navigation(lazyRoute('/more/availability/:feature',notFound),v7Modules.availability),handle:{notFound:true}}]:[]),
 lazyRoute('/insights/life',createLazyModule(()=>import('../features/life/Progress'))),
 lazyRoute('/life/weekly',createLazyModule(()=>import('../features/life/brief/Page'))),
 ...readerRoutes(),
 lazyRoute('/life/web',createLazyModule(()=>import('../features/life/web/Page'))),
 lazyRoute('/life/memory',createLazyModule(()=>import('../features/life/memory/Page'))),
 // Use AppShell's v7 fallback while the Reader has its own route family.
 {...lazyRoute('/read',v7Modules.readerLibrary),handle:{notFound:true}},
];
