import {Suspense,useLayoutEffect} from 'react';
import {useOutlet,useLocation,useMatches} from 'react-router';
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
import {applyPaper} from '../ui/v7/paper';
import {useV8RouteGround} from '../ui/v7/grounds';
// Only the selected shell and its styles are needed on the first route.
const LegacyShell=retryLazy(()=>import('./LegacyShell'));

function applyV8Look(enabled:boolean){
 const root=document.documentElement;
 const wasEnabled=root.hasAttribute('data-v8');
 root.toggleAttribute('data-v8',enabled);
 if(enabled||wasEnabled)applyPaper();
}

// Set the appearance before the first route mounts, including standalone screens.
if(typeof document!=='undefined'&&isFlagOn('v8Look'))applyV8Look(true);

export default function AppShell(){
 const outlet=useOutlet(),location=useLocation(),beta=useSurfaceBeta();
 const v8=isFlagOn('v8Look');
 // V32: the catch-all route (an address Lemma does not know) is a v7 page of its own when v7 is on.
 const matches=useMatches();
 const notFound=matches.some(match=>(match.handle as {notFound?:boolean}|undefined)?.notFound===true)
  ||(!isFlagOn('money')&&v7ScreenFor(location.pathname)==='money');
 const screen=notFound&&isFlagOn('v7Shell')?'not-found':v7Screen(location.pathname,location.search),v7=screen!==null,v6=isFlagOn('v6Shell')&&!v7;
 useRouteReadingFocus(location.pathname,v7);
 useLayoutEffect(()=>{applyV8Look(v8);},[v8]);
 useLayoutEffect(()=>()=>{
  const root=document.documentElement;
  root.removeAttribute('data-v8');
  root.removeAttribute('data-v8-muted');
 },[]);
 useV8RouteGround(location.pathname,location.search,v8);
 useLayoutEffect(()=>{setShellRoot(v7?'v7':v6?'v6':'legacy');if(!v7)setV6Root(v6);loadShellFonts(v7||v8);return ()=>setShellRoot('legacy');},[v6,v7,v8]);
 useLayoutEffect(()=>{document.documentElement.toggleAttribute('data-v7-room',v7&&isFlagOn('v7Room'));return()=>document.documentElement.removeAttribute('data-v7-room');},[v7]);
 if(v8&&location.pathname==='/kit')return <Suspense fallback={<RouteFallback/>}><V7Shell immersive capture={false}>{outlet}</V7Shell></Suspense>;
 // The kit, sign-in and first run stand alone: no tab bar or capture.
 if(screen==='kit'||screen==='sign-in'||screen==='welcome')return <><BootReady/><OfflineBanner/><Suspense fallback={<RouteFallback/>}>{outlet}</Suspense></>;
 if(v7)return <Suspense fallback={<RouteFallback/>}><V7Shell immersive={V7_DETAIL_SCREENS.has(screen)||(screen==='money'&&isMoneyTaskRoute(location.pathname))} capture={(screen!=='atlas'||beta)&&screen!=='path'&&screen!=='checkpoint'&&screen!=='tutor'&&screen!=='session'&&screen!=='card'}>
  <Suspense fallback={<RouteFallback/>}>{isFlagOn('v7Room')&&!matches.some(match=>isRouteChunkFailure(match.loaderData))&&/^(?:\/projects(?:\/new)?|\/p\/[^/]+|\/cards(?:\/\d+)?)$/.test(location.pathname)?<LibrarySplit>{outlet}</LibrarySplit>:outlet}</Suspense>
 </V7Shell></Suspense>;
 return <Suspense fallback={null}><LegacyShell v6={v6}>{outlet}</LegacyShell></Suspense>;
}
