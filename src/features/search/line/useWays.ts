import {createContext,createElement,useCallback,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,
  useSyncExternalStore,type ReactNode} from 'react';
import {useLocation,useNavigate} from 'react-router';
import {useQuery} from '@tanstack/react-query';
import {slashWords} from '../../../actions/examples';
import {done} from '../../../app/line/doneCard';
import {findWays,type Way} from '../../../app/line/ways';
import {wayTable} from '../../../app/line/wayTable';
import {readOpened,rememberOpened} from '../../../app/line/opened';
import {useHome,useProjects} from '../../../data/hooks';
import {authGeneration,authOwner} from '../../../data/authBoundary';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {browserWayAvailable,browserWaySites,openBrowser,openBrowserWay} from '../../../platform/browser';
import type {NativeBrowserWayPage} from '../../../platform/bridge';
import {PLACES_READY,publishPlaces} from '../../../platform/places';
import {lineOn} from '../../../ui/line/flag';
import {recentSession,subscribeRecentSession} from '../../../ui/v7/recentScope';
import {libraryBooks} from '../../reader/library/model';
import {useBrowserSettings} from '../../settings/browserSettings';
import {SEARCH_HISTORY_CHANGED} from '../history';
import {previewSearchCommands,runSearchCommand} from '../commands';
import {wayChoices,type WayChoice} from './Ways';

type Source={table:readonly Way[];ready:boolean;request:()=>void;openWeb?:()=>void};
const WaysContext=createContext<Source|null>(null);
const noRequest=()=>{};
// Hidden readers and the standalone pad unmount the frame. Keep only the
// requesting session, never a book name, link or an earlier account's data.
let requestedFor:string|undefined;
const commands=()=>previewSearchCommands('/').map(command=>command.id).filter(word=>slashWords.includes(word));

/** Visits are recorded independently of which navigation control was used.
 * Only a path and the recognized route selectors survive rememberOpened. */
export function useVisit(){
  const {pathname,search}=useLocation();
  const session=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession);
  useLayoutEffect(()=>{
    if(lineOn()&&session===recentSession())rememberOpened(pathname+search);
  },[pathname,search,session]);
}

/** The frame and the writing field consume one table. Books join it only after
 * the first slash, even on the phone that receives the table at start. */
export function WaySource({children,openWeb}:{children:ReactNode;openWeb?:()=>void}){
  const session=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession);
  return createElement(OwnerWays,{key:session,session,openWeb,children});
}

function OwnerWays({session,children,openWeb}:{session:string;children:ReactNode;openWeb?:()=>void}){
  const {pathname,search}=useLocation();
  const projects=useProjects(),home=useHome();
  const [wantBooks,requestBooks]=useState(requestedFor===session);
  const request=useCallback(()=>{
    if(session!==recentSession())return;
    requestedFor=session;
    requestBooks(true);
  },[session]);
  const [epoch,check]=useState(0);
  const [visits,update]=useState(readOpened);
  useEffect(()=>{update(readOpened());},[pathname,search]);
  useEffect(()=>{
    const ready=()=>check(n=>n+1);
    const refresh=()=>update(readOpened());
    window.addEventListener(PLACES_READY,ready);
    window.addEventListener(SEARCH_HISTORY_CHANGED,refresh);
    return ()=>{
      window.removeEventListener(PLACES_READY,ready);
      window.removeEventListener(SEARCH_HISTORY_CHANGED,refresh);
    };
  },[]);
  const browser=browserWayAvailable(),settings=useBrowserSettings();
  const sites=useQuery({queryKey:['web-ways',session,epoch],queryFn:browserWaySites,
    enabled:browser,networkMode:'always',gcTime:0,retry:false,meta:{persist:false}});
  const withBooks=isFlagOn('reader');
  const library=useQuery({queryKey:['reader-library',getMode(),authOwner(),authGeneration()],
    enabled:withBooks&&wantBooks,retry:false,staleTime:30_000,queryFn:async()=>{
      const {loadLibrary}=await import('../../reader/library/data');
      if(session!==recentSession())throw Error('Reopen the bar.');
      return loadLibrary();
    }});
  const books=useMemo(()=>withBooks&&wantBooks&&library.data?
    libraryBooks(library.data).books.map(({source})=>({id:source.id,name:source.title})):[],[withBooks,wantBooks,library.data]);
  const subjects=projects.data??home.data?.projects;
  const exams=home.data?.exam?.sittings;
  const table=useMemo(()=>wayTable({projects:subjects??[],books,exams,enabled:isFlagOn,
    sites:browser?sites.data??[]:[],browser,opened:visits,now:new Date(),browserSettings:settings}),
    [subjects,books,exams,sites.data,browser,visits,settings.preference,settings.showNativeSettings]);
  const settled=!library.isPending||library.fetchStatus==='paused';
  const ready=(!!subjects||projects.isError)&&(!browser||!sites.isPending)&&(!withBooks||!wantBooks||settled);
  useEffect(()=>{
    if(ready&&lineOn()&&session===recentSession())void publishPlaces(table,session);
  },[ready,table,session,epoch]);
  const complete=ready&&(!withBooks||wantBooks);
  return createElement(WaysContext.Provider,{value:{table,ready:complete,request,openWeb}},children);
}

export function useWays(text:string,enabled:boolean,write:(line:string)=>void,clear:()=>void) {
  const shared=useContext(WaysContext);
  const active=enabled&&text.startsWith('/');
  const fallback=useMemo(()=>shared||!active?[]:wayTable({projects:[],books:[],enabled:isFlagOn,sites:[],
    browser:false,opened:readOpened(),now:new Date()}),[!!shared,active]);
  const {request=noRequest,table=fallback,ready=true,openWeb}=shared??{};
  const session=recentSession();
  const navigate=useNavigate();
  const location=useLocation();
  const current=useRef('');
  const pending=useRef(false);
  const [busy,wait]=useState(false);
  const [selected,choose]=useState<{text:string;key:string}>();
  const reading=useMemo(()=>{
    if(!active)return;
    const result=findWays(table,text,commands());
    if(!result)return;
    return {result,view:wayChoices(table,text,result)};
  },[active,text,table]);
  useLayoutEffect(()=>{
    current.current=active?text:'';
    return ()=>{current.current='';};
  },[active,text]);
  useEffect(()=>{if(active)request();},[active,request]);
  useEffect(()=>choose(undefined),[text]);
  if(!reading)return;
  const {result,view}=reading;
  const chosen=selected?.text===text?view.entries.find(row=>row.key===selected.key):undefined;
  const primary=chosen??view.best;
  const live=()=>current.current===text&&session===recentSession();
  const open=async(way?:Way)=>{
    if(pending.current||!live())return;
    pending.current=true;wait(true);
    try{
      if(way){
        const to=way.to;
        if(to==='/browser'&&openWeb)openWeb();
        else if(to.startsWith('/')){
          if(to==='/pad'){
            // This branch has no LineFrame to record a visit. The hash router
            // resolves the navigation after redirects or a refused transition.
            await navigate(to);
            if(session===recentSession()&&lineOn()&&window.location.hash==='#'+to)rememberOpened(to);
          }else void navigate(to);
        }
        else {
          const result=to.startsWith('web:')?await openBrowserWay(to.slice(4) as NativeBrowserWayPage):
            browserWayAvailable()?await openBrowser(to):'unsupported';
          if(!live())return;
          if(result!=='opened')throw Error('Cannot open this browser page.');
          rememberOpened(to);
        }
      }else if(result.runs==='read'){
        const preview=previewSearchCommands('/read')[0];
        if(!preview?.execute)throw Error('Reader unavailable.');
        await runSearchCommand(preview,{getLocation:()=>location.pathname+location.search,
          navigate:(to,options)=>{if(live())void navigate(to,options);}});
      }else return;
      if(live())clear();
    }catch{if(live())done({title:'Couldn’t open this.',fault:true});}
    finally{pending.current=false;if(session===recentSession())wait(false);}
  };
  const pick=(row:WayChoice)=>{
    if(!live()||pending.current)return;
    if(row.write!==undefined)write(row.write);
    else if(row.way)void open(row.way);
  };
  const move=(direction:number)=>{
    if(!view.entries.length)return;
    const index=primary?view.entries.indexOf(primary):direction===1?-1:0;
    const next=view.entries[(index+direction+view.entries.length)%view.entries.length];
    choose({text,key:next.key});
  };
  const into=primary?.into;
  const canOpen=!!(chosen||result.opens||result.runs);
  return {view,pick,move,ready,active:chosen?.key,busy,canOpen,
    nextPlace:into?()=>write(into):undefined,
    submit:()=>chosen?pick(chosen):void open(result.opens??undefined)};
}
