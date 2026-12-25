import {lazy,Suspense,useState,type ComponentType} from 'react';
import {useLoaderData,useLocation,useRevalidator,type LoaderFunctionArgs,type RouteObject} from 'react-router';
import RouteError,{RouteErrorScreen,RouteFallback} from './RouteError';
import {surfaceBetaEnabled} from './surfaceBeta';
import {isFlagOn} from '../flags';
import {linePageFor} from './line/pages';

type RouteModule={default:ComponentType};
type RouteChunk={read:()=>Promise<RouteModule>;peek?:()=>RouteModule|undefined};
const failed={routeChunkFailed:true} as const;
type LoadResult=typeof failed|null;
export const isRouteChunkFailure=(data:unknown)=>Boolean(data&&typeof data==='object'&&'routeChunkFailed' in data);

/** Share evaluation between the browser's loader and the instant-navigation fallback. */
export function lazyRoute(path:string,chunk:RouteChunk,prepare?:()=>Promise<unknown>):RouteObject{
 let loaded:ComponentType|undefined;
 function ready(){return loaded??(!prepare?chunk.peek?.()?.default:undefined);}
 async function load(){
  const Screen=ready();
  if(Screen)return Screen;
  const [module]=await Promise.all([chunk.read(),prepare?.()]);
  loaded=module.default;
  return loaded;
 }
 function RetryRoute(){
  const revalidator=useRevalidator();
  const [Screen,setScreen]=useState<ComponentType|null>(null),[busy,setBusy]=useState(false);
  async function retry(){
   if(busy)return;
   setBusy(true);
   try{const Loaded=await load();setScreen(()=>Loaded);void revalidator.revalidate();}
   catch{/* Leave the local recovery action available. */}
   finally{setBusy(false);}
  }
  return Screen?<Screen/>:<RouteErrorScreen onRetry={()=>{void retry();}} busy={busy}/>;
 }
 const LazyBody=lazy(async()=>{
  try{return {default:await load()};}
  catch{return {default:RetryRoute};}
 });
 // OS-L109: a page of the new look takes the route (or one section of it) when its area has registered one.
 function Screen(){
  const {search}=useLocation(),line=linePageFor(path,search);
  if(!line)return <OwnScreen/>;
  return <Suspense key={line.key} fallback={<RouteFallback/>}><line.Page/></Suspense>;
 }
 function OwnScreen(){
  const result=useLoaderData<LoadResult>();
  // Keep a mounted screen stable when the navigation preference changes.
  const [Body]=useState<ComponentType>(()=>ready()??LazyBody);
  if(result?.routeChunkFailed&&!loaded)return <RetryRoute/>;
  return <Suspense fallback={<RouteFallback/>}><Body/></Suspense>;
 }
 // The loader holds the current screen while a cold destination paints its preview.
 return {path,errorElement:<RouteError/>,Component:Screen,
  loader:(args?:Partial<LoaderFunctionArgs>):LoadResult|Promise<LoadResult>=>{
   const line=linePageFor(path,args?.request?new URL(args.request.url).search:'');
   // Its own error boundary shows a chunk that did not load; the route's Retry then reads it again.
   if(line)return line.chunk.read().then(()=>null,()=>null);
   return !isFlagOn('v7Shell')||surfaceBetaEnabled()
    ?load().then(()=>null,()=>failed)
    :null;
  }};
}

export function eagerRoute(path:string,Component:ComponentType):RouteObject{
 return {path,Component,errorElement:<RouteError/>};
}
