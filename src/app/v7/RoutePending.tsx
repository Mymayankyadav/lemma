import {useContext,useEffect,useImperativeHandle,useLayoutEffect,useRef,useState,type Ref,type RefObject} from 'react';
import {flushSync} from 'react-dom';
import {UNSAFE_DataRouterContext,useLocation,useNavigation} from 'react-router';
import {durations} from '../../ui/v7/motion';
import {markLoadingSurface,routeLoadingLabel,RouteSkeleton} from '../RouteError';
import {routeModule} from './routeScreens';

export function updatePendingTab(bar:HTMLElement|null|undefined,index:number,changing:boolean){
 if(!bar)return;
 const intended=changing?index:-1;
 bar.toggleAttribute('data-tab-pending',intended>=0);
 if(intended>=0)bar.style.setProperty('--v7-pending-tab-index',String(intended));
 else bar.style.removeProperty('--v7-pending-tab-index');
 bar.querySelectorAll('.v7-tab').forEach((link,position)=>link.toggleAttribute('data-tab-destination',position===intended));
}

export type RoutePendingHandle={preview:(path:string)=>void};

export default function RoutePending({ref,shell,trigger,tabs,immediate}:{ref:Ref<RoutePendingHandle>;shell:RefObject<HTMLDivElement|null>;trigger:RefObject<HTMLAnchorElement|null>;tabs:readonly {to:string}[];immediate:boolean}){
 const navigation=useNavigation(),{pathname}=useLocation();
 const router=useContext(UNSAFE_DataRouterContext)?.router;
 const path=navigation.location?.pathname,key=navigation.location?.key;
 const [activated,setActivated]=useState<string|null>(null),frame=useRef(0);
 useImperativeHandle(ref,()=>({preview(next){
  const chunk=routeModule(next);
  if(!immediate||next===pathname||!chunk||chunk.peek())return;
  // React Router's transition update can yield after a click. Commit the small preview before that frame.
  flushSync(()=>setActivated(next));
  cancelAnimationFrame(frame.current);
  frame.current=requestAnimationFrame(()=>{
   if(router?.state.navigation.location?.pathname!==next)setActivated(current=>current===next?null:current);
  });
 }}),[immediate,pathname,router]);
 useEffect(()=>()=>cancelAnimationFrame(frame.current),[]);
 useLayoutEffect(()=>{setActivated(null);},[pathname]);
 useEffect(()=>{if(path)setActivated(current=>current===path?null:current);},[path]);
 useLayoutEffect(()=>{
  const link=trigger.current;
  if(!key){trigger.current=null;return;}
  if(!link?.isConnected||link.classList.contains('v7-tab')||link.hash.split('?')[0]!=='#'+path)return;
  link.dataset.routeDestination='';
  return ()=>{delete link.dataset.routeDestination;if(trigger.current===link)trigger.current=null;};
 },[trigger,path,key]);
 useLayoutEffect(()=>{
  const bar=shell.current?.querySelector<HTMLElement>('.v7-tabbar');
  const index=tabs.findIndex(tab=>tab.to===path);
  if(!bar||index<0||path===pathname||!tabs.some(tab=>tab.to===pathname))return;
  updatePendingTab(bar,index,true);
  return()=>updatePendingTab(bar,-1,false);
 },[shell,tabs,path,pathname]);
 const [skeleton,setSkeleton]=useState<string|null>(null),[progress,setProgress]=useState<string|null>(null);
 useEffect(()=>{
  if(!key||!path||path===pathname)return;
  const progressTimer=window.setTimeout(()=>setProgress(key),durations.progressDelay*1000);
  const skeletonTimer=immediate?undefined:window.setTimeout(()=>setSkeleton(key),durations.skeletonDelay*1000);
  return ()=>{
   window.clearTimeout(progressTimer);window.clearTimeout(skeletonTimer);
   setProgress(null);setSkeleton(null);
  };
 },[key,path,pathname,immediate]);
 // Keep a cold preview mounted until the route commits, even if the chunk settles mid-render.
 const coldVisit=useRef<string|null>(null);
 const previewPath=activated??path;
 const cold=!!(immediate&&previewPath&&previewPath!==pathname&&(activated||(key&&(coldVisit.current===key||!routeModule(previewPath)?.peek()))));
 useLayoutEffect(()=>{
  coldVisit.current=cold?key??null:null;
 },[cold,key]);
 if(!previewPath||previewPath===pathname||(!cold&&!key))return null;
 return <>
  {progress===key&&<div ref={markLoadingSurface} className="lemma-route-progress" aria-hidden="true" data-loading-surface="route-progress"/>}
  {(cold||skeleton===key)&&<div key={previewPath} ref={markLoadingSurface} className="lemma-route-preview" role="status" data-loading-surface="route-skeleton" data-immediate={cold||undefined}>
   <span className="v7-sr-only">{routeLoadingLabel(previewPath)}</span><RouteSkeleton path={previewPath}/>
  </div>}
 </>;
}
