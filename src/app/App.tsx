import {useEffect,useState} from 'react';
import {readDeviceSession} from '../data/deviceSession'
import {forgetOfflineCursor} from '../lib/offline-cache'
import {notebookSessionFence,prepareNotebookSnapshot,watchNotebookAccount} from './useNotebookSnapshot'
import {NotebookQueryClient} from '../data/sync/queryClient'
import {prefetchNotebookBoot} from '../data/sync/boot'
import {bindNotebookCalls} from '../data/sync/notebookCalls'
import {getApi} from '../data'
import {isLifeWorkspaceLaunch} from '../features/home/v7/lifeWorkspaceBoot'
import {surfaceBetaEnabled} from './surfaceBeta';
import {subscribeSurfaceBeta} from './surfaceBetaPreference';
import {StudyUiRelease} from '../data/StudyUiRelease';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query'
import { createHashRouter, RouterProvider,Navigate,Outlet,type RouteObject } from 'react-router'
import { LemmaError } from '../data/api'
import { getMode } from '../data/mode'
import AppShell from './AppShell'
import AuthGate from './AuthGate'
import ErrorBoundary from './ErrorBoundary'
import RouteError,{RouteFallback} from './RouteError'
import ToastHost from './ToastHost'
import PwaStatus from './PwaStatus'
import { screenRoutes } from './routes'
import { calendarRoute } from './calendarRoute'
import { tasksRoute } from './tasksRoute'
import { weekRoute } from './weekRoute'
import {isFlagOn} from '../flags'
import {v12On} from '../ui/v12/flag'
import {v7Modules} from './v7/routeScreens'
import {createLazyModule} from './lazyModule'
import {lazyRoute} from './lazyRoute'
import {V7MotionConfig} from '../ui/v7/MotionConfig'
import BootReady from './BootReady'
import RouteHandoff from './v7/RouteHandoff'
import {trackPendingInbox} from '../features/proposals/v7/inboxEarlyKeys'
const OfflinePadPage=createLazyModule(()=>import('../features/pad/OfflinePadPage'))
const PracticePage=createLazyModule(()=>import('../features/practice/Page'))
const DayRitual=createLazyModule(()=>import('../features/ritual/Page'))
const TimeLog=createLazyModule(()=>import('../features/time-log/Page'))
const WelcomeV7=createLazyModule(()=>import('../features/sign-in/v7/WelcomeV7'))
const NotFoundV7=createLazyModule(()=>import('./v7/NotFoundV7'))
const ComingSoonGoals=createLazyModule(()=>import('../features/goals/ComingSoonGoals'))
const ComingSoonMindful=createLazyModule(()=>import('../features/mindful/ComingSoonMindful'))
const ComingSoonGoalScreen=createLazyModule(()=>import('../features/v12preview/GoalScreens'))
const ComingSoonMindfulScreen=createLazyModule(()=>import('../features/v12preview/MindfulScreens'))
// TanStack's online listener can miss the event that preceded a cold offline launch.
onlineManager.setOnline(navigator.onLine!==false)
const networkMode=getMode()==='demo'?'always':'online'
const queryClient = new NotebookQueryClient({defaultOptions: {queries: {
 networkMode, staleTime: 30_000, refetchOnWindowFocus: true,
 retry: (count, error) => !(error instanceof LemmaError && ['auth', 'not_found', 'invalid', 'not_implemented'].includes(error.code)) && count < 2,
 retryDelay: attempt=>Math.min(2_000,250*2**attempt),
}, mutations: {networkMode, retry: false}}})
bindNotebookCalls(queryClient)
// Resolve the returning owner's disk snapshot before the router can mount a
// Study/Today observer. Login callbacks and explicit sign-in never hydrate.
const returningSession=(()=>{
 if(getMode()!=='live'||location.hash.slice(1).split('?',1)[0]==='/sign-in'||new URLSearchParams(location.search).has('code'))return null
 try{if(sessionStorage.getItem('lemma:sign-in-return')||sessionStorage.getItem('lemma:oauth-return'))return null}catch{/* Storage unavailable */}
 return readDeviceSession()
})()
const returningSessionCurrent=returningSession?notebookSessionFence(returningSession,queryClient):()=>false
// Bind before starting IndexedDB, not in a component effect.
if(getMode()==='live')watchNotebookAccount(queryClient,readDeviceSession())
const notebookReady=returningSession?prepareNotebookSnapshot(returningSession,queryClient):Promise.resolve(null)
const allowKit=import.meta.env.DEV||import.meta.env.MODE==='test'||import.meta.env.VITE_ALLOW_FLAG_OVERRIDES==='1';
const v7=isFlagOn('v7Shell');
const routes = [{element: <AuthGate><StudyUiRelease><AppShell /></StudyUiRelease></AuthGate>, errorElement: <RouteError />, HydrateFallback:()=>null,children: [
 ...screenRoutes.filter(route=>route.path!=='/kit'||allowKit),
 calendarRoute,
 tasksRoute,
 weekRoute,
 {...lazyRoute('/notes/new',createLazyModule(()=>import('../features/capture/NewQuoteNote'))),handle:{notFound:true}},
 ...(isFlagOn('v6Shell')||v7?[
  lazyRoute('/today/close',v7?v7Modules.closeDay:DayRitual),
  lazyRoute('/log',v7?v7Modules.log:TimeLog),
  lazyRoute('/practice',v7?v7Modules.practice:PracticePage),
 ]:[]),
 ...(v7?[
  ...['/p/:slug/tutor','/p/:slug/cp/:code/tutor'].map(path=>lazyRoute(path,v7Modules.tutor)),
  lazyRoute('/focus',v7Modules.focus),
  lazyRoute('/welcome',WelcomeV7),
  // V12 (Q5, Q16): Goals & habits and Mindful practice are previews ("Coming soon") behind v12Look; no data, no writes.
  // Like /notes/new they use AppShell's v7 fallback classification, so the navigation shows as the frames draw it.
  ...(v12On()?[{...lazyRoute('/goals',ComingSoonGoals),handle:{notFound:true}},{...lazyRoute('/mindful',ComingSoonMindful),handle:{notFound:true}},{...lazyRoute('/goals/:screen',ComingSoonGoalScreen),handle:{notFound:true}},{...lazyRoute('/mindful/:screen',ComingSoonMindfulScreen),handle:{notFound:true}}]:[]),
 ]:[]),
 // V32: v7 explains unknown addresses; legacy goes to Today.
 v7?{...lazyRoute('*',NotFoundV7),handle:{notFound:true}}:{path:'*',element:<Navigate to="/" replace/>},
]}, ...(v7&&isFlagOn('padLocal')?[{
 element:<><BootReady/><Outlet/></>,HydrateFallback:()=>null,
 children:[lazyRoute('/pad/:checkpointId?',OfflinePadPage)],
}]:[])] satisfies RouteObject[]
const router = createHashRouter(v7?[{element:<RouteHandoff/>,HydrateFallback:surfaceBetaEnabled()?RouteFallback:()=>null,children:routes}]:routes)
if (import.meta.env.DEV || import.meta.env.VITE_ALLOW_FLAG_OVERRIDES === '1') {
 // Give the route audit the same inventory the router actually registered in this build.
 const paths = (entries: readonly RouteObject[], parent = ''): string[] => entries.flatMap(({path, children}) => {
  const fullPath = path === undefined ? parent : path.startsWith('/') ? path : [parent, path].filter(Boolean).join('/');
  return [...(path === undefined ? [] : [fullPath]), ...paths(children ?? [], fullPath)];
 });
 Object.defineProperty(window, '__lemmaAuditRoutes', {value: paths(router.routes), configurable: true});
}
router.subscribe(({navigation,location})=>trackPendingInbox(navigation.location?.pathname,location.pathname));
export default function App(){
 const [ready,setReady]=useState(!returningSession)
 useEffect(()=>{
  if(!returningSession)return
  let active=true
  void notebookReady.then(()=>{
   if(!active)return
   if(!returningSessionCurrent()){
    queryClient.clear()
    forgetOfflineCursor(queryClient,returningSession.ownerId)
   }else if(isFlagOn('v6Shell')&&navigator.onLine!==false&&!isLifeWorkspaceLaunch()){
    // Study's independent reads start together, in parallel with Today's. A compact Life Today starts its own
    // network-only boot and needs none of them: prefetching projects and decks there broke its request budget
    // (life-today.spec.ts); Study reads them when it opens.
    void prefetchNotebookBoot(queryClient,getApi(),returningSessionCurrent)
   }
   setReady(true)
  })
  return()=>{active=false}
 },[])
 useEffect(()=>{
  let moneyEnabled=isFlagOn('money');
  return subscribeSurfaceBeta(()=>{
   const enabled=isFlagOn('money');
   if(enabled===moneyEnabled)return;
   moneyEnabled=enabled;
   void queryClient.invalidateQueries({queryKey:['home']});
  });
 },[]);
 return <ErrorBoundary><QueryClientProvider client={queryClient}><V7MotionConfig>
  {ready&&<RouterProvider router={router}/>}<ToastHost/><PwaStatus/>
 </V7MotionConfig></QueryClientProvider></ErrorBoundary>
}
