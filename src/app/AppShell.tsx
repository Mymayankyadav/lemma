import {Suspense,useLayoutEffect} from 'react';
import {useOutlet,useLocation,useMatches,useMatch} from 'react-router';
import {isFlagOn} from '../flags';
import {setV6Root} from './v6Root';
import {loadShellFonts} from './shellFonts';
import {setShellRoot} from './shellRoot';
import {v7Screen,v7ScreenFor,V7_DETAIL_SCREENS} from './v7Kit';
import {useRouteReadingFocus} from './v7/useRouteReadingFocus';
import {isMoneyTaskRoute} from '../features/money/taskRoute';
import OfflineBanner from './OfflineBanner';
import {RouteFallback} from './RouteError';
import {retryLazy} from './lazyModule';
import {isRouteChunkFailure} from './lazyRoute';
import {LibrarySplit} from './v7/libraryChunk';
import {V7Shell} from './shellChunks';
import BootReady from './BootReady';
import {useSurfaceBeta} from './surfaceBeta';
import {bootV8Appearance,syncV8Appearance} from '../styles/v8Appearance';
import {v12On} from '../ui/v12/flag';
import type {V7Screen} from './v7Kit';
// Only the selected shell and its styles are needed on the first route.
const LegacyShell=retryLazy(()=>import('./LegacyShell'));

// Set the appearance before the first route mounts, including standalone screens.
bootV8Appearance();

/** V12 · the detail screens the frames draw with the app navigation and Capture (path, checkpoint, card, session, plan
 *  proposal, review results, and Money's tasks; VP01): with v12Look on they are no longer immersive. The focus tier (tutor, focus, close
 *  the day, review round) and Pad keep the shell without navigation. */
const V12_DETAIL_WITH_NAV:ReadonlySet<V7Screen>=new Set(['path','checkpoint','card','session','plan-proposal','review-done']);

export default function AppShell(){
 const outlet=useOutlet(),location=useLocation(),beta=useSurfaceBeta();
 const v8=isFlagOn('v8Look');
 const kitMatch=useMatch('/kit'),v8Kit=v8&&kitMatch!==null;
 // V32: the catch-all route (an address Lemma does not know) is a v7 page of its own when v7 is on.
 const matches=useMatches();
 const notFound=matches.some(match=>(match.handle as {notFound?:boolean}|undefined)?.notFound===true)
  ||(!isFlagOn('money')&&v7ScreenFor(location.pathname)==='money');
 const screen=v8Kit?'kit':notFound&&isFlagOn('v7Shell')?'not-found':v7Screen(location.pathname,location.search),v7=screen!==null,v6=isFlagOn('v6Shell')&&!v7;
 useRouteReadingFocus(location.pathname,v7);
 useLayoutEffect(()=>{syncV8Appearance(location.pathname,location.search);},[v8,location.pathname,location.search]);
 // Hash-router pushes do not dispatch hashchange. The sibling Pad route keeps
 // the document appearance when this shell unmounts after that push.
 useLayoutEffect(()=>()=>syncV8Appearance(),[]);
 useLayoutEffect(()=>{setShellRoot(v7?'v7':v6?'v6':'legacy');if(!v7)setV6Root(v6);loadShellFonts(v7||v8);return ()=>setShellRoot('legacy');},[v6,v7,v8]);
 useLayoutEffect(()=>{document.documentElement.toggleAttribute('data-v7-room',v7&&isFlagOn('v7Room'));return()=>document.documentElement.removeAttribute('data-v7-room');},[v7]);
 // V12 (frame kit): the kit is in the Settings stack, so the rail shows beside it on a tablet or desktop.
 if(v8Kit)return <Suspense fallback={<RouteFallback/>}>{v12On()?<V7Shell>{outlet}</V7Shell>:<V7Shell immersive capture={false}>{outlet}</V7Shell>}</Suspense>;
 // The kit, sign-in and first run stand alone: no tab bar or capture.
 if(screen==='kit'||screen==='sign-in'||screen==='welcome')return <><BootReady/><OfflineBanner/><Suspense fallback={<RouteFallback/>}>{outlet}</Suspense></>;
 // V12: Money's pages and tasks are detail screens with the navigation too (frames money-ask, money-log, money-receipt…).
 const v12Nav=v7&&v12On()&&(V12_DETAIL_WITH_NAV.has(screen)||screen==='money');
 if(v7)return <Suspense fallback={<RouteFallback/>}><V7Shell immersive={!v12Nav&&(V7_DETAIL_SCREENS.has(screen)||(screen==='money'&&isMoneyTaskRoute(location.pathname)))} capture={v12Nav||((screen!=='atlas'||beta)&&screen!=='path'&&screen!=='checkpoint'&&screen!=='tutor'&&screen!=='session'&&screen!=='card')}>
  <Suspense fallback={<RouteFallback/>}>{isFlagOn('v7Room')&&!matches.some(match=>isRouteChunkFailure(match.loaderData))&&/^(?:\/projects(?:\/new)?|\/p\/[^/]+|\/cards(?:\/\d+)?)$/.test(location.pathname)?<LibrarySplit>{outlet}</LibrarySplit>:outlet}</Suspense>
 </V7Shell></Suspense>;
 return <Suspense fallback={null}><LegacyShell v6={v6}>{outlet}</LegacyShell></Suspense>;
}
