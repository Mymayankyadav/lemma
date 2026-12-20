import {useStateGround} from '../ui/v7/grounds';
import {useLayoutEffect} from 'react';
import {Link,useLocation,useNavigate} from 'react-router';
import {v7ScreenFor,type V7Screen} from './v7Kit';
import BootReady from './BootReady';
import {useSurfaceBeta} from './surfaceBeta';
import {isFlagOn} from '../flags';
import {resetFailedLazyComponents} from './lazyModule';
import {v12On} from '../ui/v12/flag';
import {V12Bar} from '../ui/v12/AppBar';

export default function RouteError(){
 const location=useLocation(),navigate=useNavigate();
 // Once the boundary shows the error, Retry and either form of Back can remount the failed chunks.
 useLayoutEffect(resetFailedLazyComponents);
 return <RouteErrorScreen onRetry={()=>{void navigate(location.pathname+location.search+location.hash,{replace:true,state:location.state});}}/>;
}

export function RouteErrorScreen({onRetry,busy=false}:{onRetry:()=>void;busy?:boolean}){
 const v7=isFlagOn('v7Shell');
 useStateGround('constellated-mend');
 return <main id="main-content" className={v7?'v7-page lemma-route-error':'lemma-route-error'} aria-labelledby="route-error-title">
  <BootReady/>
  <div className="lemma-route-error-copy" role="alert">
   <h1 id="route-error-title">Couldn’t open this screen</h1>
   <p>Try opening this screen again. If it still won’t open, reload the app.</p>
  </div>
  <div className="lemma-route-error-actions">
   <button type="button" className={v7?'v7-button v7-primary':'lit min-h-11 px-4'} disabled={busy} aria-busy={busy} onClick={onRetry}><span>Retry</span></button>
   <button type="button" className={v7?'v7-button':'ghost min-h-11 rounded-ctl px-4'} disabled={busy} onClick={()=>{
    if(window.confirm('Reload Lemma? Unsaved changes may be lost.'))window.location.reload();
   }}><span>Reload app</span></button>
   <Link to="/">Back to Today</Link>
  </div>
 </main>;
}

const loadingTitles:Partial<Record<V7Screen,string>>={
 today:'Today',paths:'Paths',path:'Path',calendar:'Calendar',progress:'Progress',review:'Review',
 'review-run':'Review','review-done':'Review',checkpoint:'Checkpoint',focus:'Focus',cards:'Cards',card:'Card',
 inbox:'Inbox',tasks:'Tasks',settings:'Settings',atlas:'Atlas',practice:'Practice',log:'Time log',
 'close-day':'Close the day',tutor:'Tutor',session:'Session',
};

export function routeLoadingLabel(path:string){
 const screen=v7ScreenFor(path);
 const title=screen&&loadingTitles[screen];
 return title?'Opening '+title+'…':'Opening screen…';
}

/** OS-F9 (frame today-loading, Owner: "a full-screen grey skeleton with no app bar"): with v12Look the bar is on screen
 *  from the first frame, named as the frames name the hubs; the page's blocks come under it. */
const hubOf:Partial<Record<V7Screen,string>>={today:'Today',paths:'Study',review:'Study',cards:'Study',practice:'Study',calendar:'Calendar',tasks:'Calendar',progress:'Progress',log:'Progress'};
function SkeletonBar({screen}:{screen:V7Screen|null|undefined}){
 if(!screen||!v12On())return null;
 const hub=hubOf[screen],title=hub??loadingTitles[screen];
 return title?<V12Bar tier={hub?'hub':'detail'} title={title} titleAs="div"/>:null;
}

export function RouteSkeleton({path}:{path:string}){
 const screen=v7ScreenFor(path);
 const shape=screen==='calendar'?'calendar':screen==='atlas'?'atlas':
  screen==='paths'?'cards':screen==='path'||screen==='checkpoint'||screen==='card'?'detail':
  screen==='today'?'today':screen==='review'||screen==='review-run'?'review':
  screen==='tasks'||screen==='cards'||screen==='inbox'?'list':'page';
 return <>
  <div aria-hidden="true"><SkeletonBar screen={screen}/></div>
  <div className="lemma-route-skeleton" data-shape={shape} aria-hidden="true">
   <span className="lemma-route-skeleton-heading"/><span/><span/><span/>
  </div>
 </>;
}

export function markLoadingSurface(element:HTMLElement|null){
 if(element&&!element.dataset.shownAt)element.dataset.shownAt=String(performance.now());
}

export function RouteFallback(){
 const beta=useSurfaceBeta(),{pathname}=useLocation(),v7=isFlagOn('v7Shell');
 if(!v7||!beta)return <main className={v7?'v7-page lemma-route-fallback':'lemma-route-fallback'} data-loading-surface="route-generic">
  <BootReady/>
  <div role="status"><h1>Loading screen…</h1></div>
 </main>;
 return <main className="v7-page lemma-route-fallback" aria-label="Opening screen" data-route-fallback="" aria-busy="true">
  <BootReady/>
  <h1 className="sr-only">{routeLoadingLabel(pathname)}</h1>
  <div ref={markLoadingSurface} data-loading-surface="route-skeleton" role="status">
   <RouteSkeleton path={pathname}/>
  </div>
 </main>;
}
