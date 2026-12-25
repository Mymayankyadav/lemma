import {useMoneySnapshot} from '../../data/money/queries';
import {useMoneyLocked} from '../../features/money/appLock';
import {moneySearchItems} from './moneySearch';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {Globe} from 'lucide-react';
import {getApi} from '../../data';
import {useAtlas,useHome} from '../../data/hooks';
import {getTaskApi} from '../../data/tasks';
import {Button} from '../../ui/v7/Controls';
import {tutorHref} from '../../features/tutor/tutorHref';
import {chatLink} from '../../lib/chat';
import {FastTex} from '../../ui/FastTex';
import {spokenMath} from '../../lib/plain-math';
import {canonicalSearchItem,search,settingResults,type Matched,type SearchGroupName,type SearchItem,type SearchSnapshot} from './searchModel';
import {searchActionIcon,searchGroupIcon} from './searchIcons';
import {isFlagOn} from '../../flags';
import {browserAvailable,openBrowser} from '../../platform/browser';
import {readRoomRecent,rememberRoomItem} from '../../ui/v7/room';
import {recentSession,recentStorageKey,subscribeRecentSession} from '../../ui/v7/recentScope';
import {useStudyUi} from '../../data/StudyUiRelease';
import LemmaBar from '../../features/search/LemmaBar';
import {searchAddress} from '../../features/search/intent';
import {shareWaiting} from '../../data/attachments/intake';
import LazyOverlay from './LazyOverlay';

const captureSource={read:()=>import('./QuickCaptureSheet')};
function needsFileEditor(moneyOnly=false){
 return isFlagOn('fileIntake') && shareWaiting() && (moneyOnly || !isFlagOn('universalSearch') || !isFlagOn('actionBar'));
}

const recentKey='lemma.v7.recent';
const readRecent=(scope:string):SearchItem[]=>{try{
 const key=recentStorageKey(recentKey,scope);if(!key)return [];
 const items=(JSON.parse(localStorage.getItem(key)??'[]') as SearchItem[]).map(canonicalSearchItem);
 return [...new Map(items.map(item=>[item.id,item])).values()].slice(0,5);
}catch{return [];}};
const writeRecent=(item:SearchItem,scope:string)=>{try{const key=recentStorageKey(recentKey,scope);if(key)localStorage.setItem(key,JSON.stringify([item,...readRecent(scope).filter(entry=>entry.id!==item.id)].slice(0,5)));}catch{/* recents are a convenience */}};
export type SearchProps={moneyOnly?:boolean;onPick:(item:SearchItem,snapshot:SearchSnapshot,state?:Record<string,unknown>)=>void;initial?:SearchSnapshot;
 onMiniBrowserOpen?:(url:string)=>void;onClose?:()=>void;onNavigate?:(to:string,options?:{replace?:boolean;state?:Record<string,unknown>})=>void;getLocation?:()=>string};
type BrowserOption={id:'browser';title:string;url:string;group?:never;parent?:never};
type SearchOption=SearchItem|BrowserOption;
function browserOption(query:string,miniOnly:boolean):BrowserOption|null{
 const address=searchAddress(query);
 if(!address)return null;
 const url=new URL(address);
 if(miniOnly&&(url.username||url.password))return null;
 return {id:'browser',title:'Go to '+url.host,url:url.href};
}
/** PLAN §6.1 G: search or jump to a path, checkpoint, card, concept, task, setting or action from the data the screens already load. */
export default function SearchSheet(props:SearchProps){
 const scope=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession);
 const openedScope=useRef(scope);
 // Reuse the capture editor only for an incoming share that this Search cannot display.
 // Keep an already-open search mounted behind it, including the user's current query.
 const [handoff,setHandoff]=useState(()=>needsFileEditor(props.moneyOnly)?scope:null);
 const openedForShare=useRef(handoff);
 useEffect(()=>{
  const offer=()=>{if(scope===recentSession()&&needsFileEditor(props.moneyOnly))setHandoff(scope);};
  window.addEventListener('v7:search',offer);
  return ()=>window.removeEventListener('v7:search',offer);
 },[scope,props.moneyOnly]);
 function closeEditor(){
  if(scope!==recentSession())return;
  setHandoff(null);
  if(openedForShare.current===scope)props.onClose?.();
 }
 const search=isFlagOn('universalSearch')?<LemmaBar key={scope} {...props} session={scope}
  initial={openedScope.current===scope?props.initial:undefined}
  onPick={(item,snapshot,state)=>{if(scope===recentSession()){if(state)props.onPick(item,snapshot,state);else props.onPick(item,snapshot);}}}/>:
 // Remount cancels private asynchronous results and clears the cached query,
 // recents and selection, even when this sheet stays open across sign-out.
 <ScopedSearchSheet key={scope} {...props} initial={openedScope.current===scope?props.initial:undefined} scope={scope}
  onPick={(item,snapshot)=>{if(scope===recentSession())props.onPick(item,snapshot);}}/>;
 return <>{search}{handoff===scope&&isFlagOn('fileIntake')&&
  <LazyOverlay key={'intake:'+scope} title="Quick capture" source={captureSource} onClose={closeEditor}
   bodyProps={{onClose:closeEditor}}/>}</>;
}
function ScopedSearchSheet({onPick,onMiniBrowserOpen,initial,moneyOnly=false,scope}:SearchProps&{scope:string}){
 const room=isFlagOn('v7Room'),studyRepair=useStudyUi();
 const home=useHome(),atlas=useAtlas();
 const [query,setQuery]=useState(initial?.query??''),[activeId,setActiveId]=useState(initial?.activeId??null);
 const moneyEnabled=isFlagOn('money'),moneyLocked=useMoneyLocked();
 const money=useMoneySnapshot(moneyEnabled&&!moneyLocked&&query.trim().length>=2);
 const moneyItems=useMemo(()=>moneyEnabled?moneySearchItems(moneyLocked||query.trim().length<2?undefined:money.data,query,{invest:isFlagOn('moneyInvest'),supplies:isFlagOn('moneySupplies'),chat:isFlagOn('moneyChat')}):[],[moneyEnabled,moneyLocked,money.data,query]);
 const [expanded,setExpanded]=useState<ReadonlySet<SearchGroupName>>(()=>new Set(initial?.expanded));
 const [checkpoints,setCheckpoints]=useState<SearchItem[]>([]),[tasks,setTasks]=useState<SearchItem[]>([]),[cards,setCards]=useState<SearchItem[]>([]);
 const [sources,setSources]=useState<SearchItem[]>([]);
 const projects=useMemo(()=>(home.data?.projects??[]).filter(project=>!project.system),[home.data]);
 // Checkpoints and tasks load once, when search first opens; cards are searched as the query grows.
 useEffect(()=>{
  if(moneyOnly)return;let live=true;
  void Promise.all(projects.slice(0,12).map(project=>getApi().getProject(project.slug).catch(()=>null))).then(details=>{
   if(!live)return;
   setCheckpoints(details.flatMap(detail=>detail?detail.checkpoints.map(cp=>({id:'cp:'+detail.project.slug+':'+cp.code,group:'Checkpoints' as const,title:cp.title,parent:detail.project.title,to:'/p/'+detail.project.slug+'/cp/'+cp.code})):[]));
  });
  void getTaskApi().listTasks({limit:50}).then(page=>{if(live)setTasks(page.items.map(task=>({id:'task:'+task.id,group:'Tasks' as const,title:task.title,to:'/tasks'})));}).catch(()=>{});
  return()=>{live=false;};
 },[projects,moneyOnly]);
 useEffect(()=>{
  setSources([]);
  if(moneyOnly||!studyRepair||query.trim().length<2)return;
  let live=true;
  const timer=window.setTimeout(()=>{void getApi().searchSources(query).then(rows=>{
   if(live)setSources(rows.map(source=>({id:'source:'+source.id,group:'Sources',title:source.title,parent:source.projectTitle,aliases:[source.short,source.filename],to:'/p/'+encodeURIComponent(source.projectSlug)+'?tab=sources&source='+encodeURIComponent(source.id)})));
  }).catch(()=>{});},120);
  return()=>{live=false;window.clearTimeout(timer);};
 },[studyRepair,query,moneyOnly]);
 useEffect(()=>{
  const text=query.trim();
  if(moneyOnly||text.length<2){setCards([]);return;}
  let live=true;
  const timer=window.setTimeout(()=>{void getApi().searchCards(text).then(rows=>{
   if(live)setCards(rows.slice(0,40).map(row=>({id:'card:'+row.noteNo,group:'Cards' as const,title:row.front,parent:projects.find(project=>project.slug===row.projectSlug)?.title??row.projectSlug,to:'/cards/'+row.noteNo})));
  }).catch(()=>{});},120);
  return()=>{live=false;window.clearTimeout(timer);};
 },[query,projects,moneyOnly]);
 const items=useMemo<SearchItem[]>(()=>moneyOnly ? moneyItems : [
  ...projects.map(project=>({id:'path:'+project.slug,group:'Paths' as const,title:project.title,parent:project.subject.name,to:'/p/'+project.slug})),
  ...checkpoints,...(studyRepair?sources:[]),...cards,
  ...(atlas.data?.concepts??[]).map(concept=>({id:'concept:'+concept.id,group:'Concepts' as const,title:concept.name,to:'/atlas?id='+concept.id})),
  ...tasks,
  ...moneyItems,
  ...settingResults,
  ...actions(home.data?.due??0),
 ],[projects,checkpoints,sources,studyRepair,cards,atlas.data,tasks,home.data,moneyItems,moneyOnly]);
 const results=useMemo(()=>search(items,query,expanded),[items,query,expanded]);
 const recent=useMemo(()=>!moneyOnly?(room?readRoomRecent(scope):readRecent(scope)):[],[room,moneyOnly,scope]);
 const idle=!query.trim(),actionItems=moneyOnly?moneyItems:items.filter(item=>item.group==='Actions');
 const canBrowse=isFlagOn('browserLinks')&&browserAvailable();
 const miniOnly=!canBrowse&&Boolean(onMiniBrowserOpen);
 const browser=useMemo(()=>canBrowse||miniOnly?browserOption(query,miniOnly):null,[canBrowse,miniOnly,query]);
 const list:SearchOption[]=idle?[...recent,...actionItems]:browser?[browser,...results.flat]:results.flat;
 const [browserError,setBrowserError]=useState<string|null>(null),openingBrowser=useRef(false);
 // Use the result identity, not its index: asynchronous results can arrive before it after Back.
 const active=Math.max(0,list.findIndex(item=>item.id===activeId));
 const activeItem=list[active];
 const [keepActiveVisible,setKeepActiveVisible]=useState(Boolean(initial?.activeId));
 const fieldRef=useRef<HTMLInputElement>(null),resultsRef=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{fieldRef.current?.focus();},[]);
 function updateQuery(value:string){
  setQuery(value);setActiveId(null);setKeepActiveVisible(false);setBrowserError(null);
  const body=resultsRef.current?.closest<HTMLElement>('.v7-sheet-body');
  if(body)body.scrollTop=0;
 }
 // Checkpoint and card results can arrive above a restored selection, moving it after the modal opens.
 // Scroll the sheet body, not the page, and leave space for the sticky search field.
 useEffect(()=>{
  const field=fieldRef.current,results=resultsRef.current,body=results?.closest<HTMLElement>('.v7-sheet-body');
  if(!keepActiveVisible||!activeItem||!field||!results||!body)return;
  let frame=0;
  const reveal=()=>{
   cancelAnimationFrame(frame);
   frame=requestAnimationFrame(()=>{
    if(document.activeElement!==field||!body.closest('dialog')?.open)return;
    const option=results.querySelector<HTMLElement>('#v7-search-'+active),bounds=option?.getBoundingClientRect();
    if(!bounds)return;
    const viewport=body.getBoundingClientRect();
    const entry=field.closest('.v7-search-entry')??field;
    const top=getComputedStyle(entry).position==='sticky'?Math.max(viewport.top,entry.getBoundingClientRect().bottom):viewport.top;
    if(bounds.top<top)body.scrollTop+=bounds.top-top;
    else if(bounds.bottom>viewport.bottom)body.scrollTop+=bounds.bottom-viewport.bottom;
   });
  };
  reveal();
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(reveal):null;
  observer?.observe(results);
  observer?.observe(body);
  return()=>{observer?.disconnect();cancelAnimationFrame(frame);};
 },[keepActiveVisible,active,activeItem,results.flat]);
 async function openInBrowser(url:string){
  if(openingBrowser.current)return;
  openingBrowser.current=true;
  setBrowserError(null);
  try{
   if(await openBrowser(url)!=='opened'&&scope===recentSession())setBrowserError(url);
  }finally{openingBrowser.current=false;}
 }
 function openItem(raw:SearchOption){
  if(scope!==recentSession())return;
  if('url' in raw){
   setActiveId(raw.id);
   if(miniOnly)onMiniBrowserOpen?.(raw.url);else void openInBrowser(raw.url);
   return;
  }
  const item=canonicalSearchItem(raw);
  // Source and Money names stay within the current search visit.
  if(item.group!=='Sources'&&item.group!=='Money'){
   if(room)rememberRoomItem(item,scope);else writeRecent({id:item.id,group:item.group,title:item.title,parent:item.parent,to:item.to},scope);
  }
  onPick(item,{query,activeId:item.id,expanded:[...expanded]});
 }
 const row=(item:SearchOption,index:number,hit?:Matched)=>{const Icon=(item.group==='Actions'?searchActionIcon[item.id]:undefined)??(item.group?searchGroupIcon[item.group]:Globe);
  const name=item.group==='Cards'?[spokenMath(item.title)||'Card',item.parent].filter(Boolean).join(' · '):undefined;
  return <button key={item.id+index} type="button" role="option" tabIndex={-1} aria-label={name} id={'v7-search-'+index} aria-selected={index===active} data-active={index===active?'true':'false'} className="v7-search-row"
   data-web-url={onMiniBrowserOpen&&'url' in item?item.url:undefined} aria-keyshortcuts={onMiniBrowserOpen&&'url' in item?'Alt+Enter':undefined}
   onMouseDown={event=>event.preventDefault()} onClick={()=>openItem(item)} onPointerMove={()=>{setKeepActiveVisible(false);setActiveId(item.id);}}>
   <Icon aria-hidden="true"/>
   <span style={'url' in item?{overflowWrap:'anywhere'}:undefined}>{hit?.match?<>{hit.before}<mark>{hit.match}</mark><span data-rest="">{hit.after}</span></>:item.group==='Cards'?<FastTex source={item.title}/>:item.title}</span>
   {item.parent&&<small>{item.parent}</small>}
  </button>;};
 let cursor=0;
 function group(name:string,children:ReactNode,actions=false){
  const label='v7-search-group-'+name.toLowerCase().replaceAll(' ','-');
  return <div key={name} className="v7-search-group" role="group" aria-labelledby={label}>
   <span id={label} className="v7-eyebrow" aria-hidden="true">{name}</span>
   <div className={'v7-search-options'+(actions?' v7-search-actions':'')} role="presentation">{children}</div>
  </div>;
 }
 return <>
  <div className="v7-search-entry"><input ref={fieldRef} data-v7-autofocus="true" className="v7-search-field" type="search" role="combobox" aria-autocomplete="list"
   aria-expanded={!!list.length} aria-controls={list.length?'v7-search-results':undefined} aria-activedescendant={activeItem?'v7-search-'+active:undefined}
   aria-label="Search" placeholder={moneyOnly?'Search Money…':'Search or jump to…'} value={query} onChange={event=>updateQuery(event.target.value)}
   onKeyDown={event=>{
    if(event.key==='Escape'&&query){event.preventDefault();event.stopPropagation();updateQuery('');return;}
    if(list.length&&(event.key==='ArrowDown'||event.key==='ArrowUp')){
     event.preventDefault();
     const next=Math.max(0,Math.min(list.length-1,active+(event.key==='ArrowDown'?1:-1)));
     setActiveId(list[next]?.id??null);
     setKeepActiveVisible(true);
    }
    else if(event.key==='Enter'&&activeItem){event.preventDefault();openItem(activeItem);}
   }}/></div>
  <div ref={resultsRef} className="v7-search-groups">
   {browser&&browserError===browser.url&&<p className="v7-alert" role="alert">Couldn’t open Lemma’s browser. Try again.</p>}
   {list.length>0&&<div id="v7-search-results" role="listbox" aria-label="Results" className="v7-search-listbox">
    {idle?<>
     {recent.length>0&&group(room?'Jump back in':'Recent',recent.map(item=>row(item,cursor++)))}
     {group(moneyOnly?'Money':'Actions',actionItems.map(item=>row(item,cursor++)),room)}
    </>:<>
     {browser&&row(browser,cursor++)}
     {results.groups.map(result=>group(result.name,result.items.map(item=>row(item,cursor++,item))))}
    </>}
   </div>}
   {(!list.length||(miniOnly&&browser&&!results.flat.length&&!moneyOnly))&&<div className="v7-search-create">
    {!list.length&&<p className="v7-meta" role="status">∅ Nothing matches “{query.trim()}”.</p>}
    {!moneyOnly&&<><Button small onClick={()=>onPick({id:'add-task-from-search',group:'Actions',title:'Add task',to:'/tasks?new=1&title='+encodeURIComponent(query.trim().slice(0,200))},{query,activeId,expanded:[...expanded]})}>Add task “{query.trim()}”</Button>
    {projects.find(project=>project.current)?<Button small onClick={()=>{
     const path=projects.find(project=>project.current)!;
     onPick({id:'ask-tutor-from-search',group:'Actions',title:'Ask your tutor',to:tutorHref(path.slug,path.current!.code)+'?question='+encodeURIComponent(query.trim())},{query,activeId,expanded:[...expanded]});
    }}>Ask your tutor</Button>:<a className="v7-button v7-small v7-secondary" target="_blank" rel="noopener noreferrer" href={chatLink('claude','Help me with '+query.trim())}>Ask your tutor</a>}</>}
   </div>}
   {!idle&&results.groups.filter(result=>result.total>result.items.length).map(result=><Button key={result.name}
    variant="ghost" small aria-label={'Show all '+result.total+' '+result.name.toLowerCase()} onClick={()=>{
     setExpanded(current=>new Set([...current,result.name]));
     fieldRef.current?.focus();
    }}>Show all {result.total} {result.name.toLowerCase()}</Button>)}
  </div>
  {!idle&&list.length>0&&<span className="v7-sr-only" role="status">{browser
   ?list.length+' '+(list.length===1?'result':'results')
   :results.flat.length+' results in '+results.groups.length+' groups'}</span>}
 </>;
}
function actions(due:number):SearchItem[]{
 return [
  {id:'action:focus',group:'Actions',title:'Quick focus',to:'/?quick=1'},
  {id:'action:review',group:'Actions',title:due>0?'Review '+due+' cards':'Review',to:'/review'},
  {id:'action:block',group:'Actions',title:'New time block',to:'/calendar?view=day&new=block'},
  {id:'action:close',group:'Actions',title:'Close the day',to:'/today/close'},
  {id:'action:day',group:'Actions',title:"Today's calendar",to:'/calendar?view=day'},
 ];
}
