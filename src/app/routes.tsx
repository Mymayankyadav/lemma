import {isFlagOn} from '../flags';
import {createLazyModule} from './lazyModule';
import {lazyRoute} from './lazyRoute';
import {v7Modules} from './v7/routeScreens';
import {libraryChunk} from './v7/libraryChunk';
import {moneyRoutes} from '../features/money/routes';
import {readerRoutes} from '../features/reader/read/routes';
import {bootSettingsAppearance} from '../features/settings/v8/appearancePreferences';
import {bootConnectionRevocations} from '../features/security/revocationRecovery';
// N150 (bug #1375): keeps an E pressed on the Inbox before its code has loaded.
import '../features/proposals/v7/inboxEarlyKeys';

// OS-L56: hydrate device accessibility and paired day/night palettes before a
// destination paints. The initializer is inert while v8Look is disabled.
bootSettingsAppearance();
bootConnectionRevocations();

const v7=isFlagOn('v7Shell');
const split=v7&&isFlagOn('v7Room');
const prepareLibrary=(screen:'paths'|'path'|'cards'|'card')=>split
 ?()=>Promise.all([libraryChunk.read(),v7Modules[screen].read()])
 :undefined;
const preparePaths=prepareLibrary('paths'),preparePath=prepareLibrary('path');
const prepareCards=prepareLibrary('cards'),prepareCard=prepareLibrary('card');

/** The canonical route inventory from design.md §6. */
export const screenRoutes=[
 lazyRoute('/',v7?v7Modules.today:createLazyModule(()=>import('../features/home/Page'))),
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
 lazyRoute('/life/browser',createLazyModule(()=>import('../features/life/NavigationPages').then(module=>({default:module.BrowserPage})))),
 lazyRoute('/more',createLazyModule(()=>import('../features/life/NavigationPages').then(module=>({default:module.MorePage})))),
 lazyRoute('/insights/life',createLazyModule(()=>import('../features/life/Progress'))),
 lazyRoute('/life/weekly',createLazyModule(()=>import('../features/life/brief/Page'))),
 ...readerRoutes(),
 lazyRoute('/life/web',createLazyModule(()=>import('../features/life/web/Page'))),
 lazyRoute('/life/memory',createLazyModule(()=>import('../features/life/memory/Page'))),
 // Use AppShell's v7 fallback while the Reader has its own route family.
 {...lazyRoute('/read',v7Modules.readerLibrary),handle:{notFound:true}},
];
