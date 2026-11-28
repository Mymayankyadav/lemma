import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {useLocation,useNavigation} from 'react-router';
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

export default function RoutePending({shell,trigger,tabs,immediate}:{shell:RefObject<HTMLDivElement|null>;trigger:RefObject<HTMLAnchorElement|null>;tabs:readonly {to:string}[];immediate:boolean}){
 const navigation=useNavigation(),{pathname}=useLocation();
 const path=navigation.location?.pathname,key=navigation.location?.key;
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
 const cold=!!(immediate&&path&&path!==pathname&&key&&(coldVisit.current===key||!routeModule(path)?.peek()));
 useLayoutEffect(()=>{
  coldVisit.current=cold?key??null:null;
 },[cold,key]);
 if(!key||!path||path===pathname)return null;
 return <>
  {progress===key&&<div ref={markLoadingSurface} className="lemma-route-progress" aria-hidden="true" data-loading-surface="route-progress"/>}
  {(cold||skeleton===key)&&<div ref={markLoadingSurface} className="lemma-route-preview" role="status" data-loading-surface="route-skeleton" data-immediate={cold||undefined}>
   <span className="v7-sr-only">{routeLoadingLabel(path)}</span><RouteSkeleton path={path}/>
  </div>}
 </>;
}
