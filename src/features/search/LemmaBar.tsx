import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {ArrowUpRight,BookOpen,Calculator,Check,Command,Globe,History,MessageCircle,Pin,Search,Wallet,X} from 'lucide-react';
import type {SearchProps} from '../../app/v7/SearchSheet';
import type {SearchItem,SearchSnapshot} from '../../app/v7/searchModel';
import {useHome} from '../../data/hooks';
import {useMoneySnapshot} from '../../data/money/queries';
import {useMoneyLocked} from '../money/appLock';
import {useAmountsRevealed} from '../money/amountReveal';
import {v12On} from '../../ui/v12/flag';
import {isFlagOn} from '../../flags';
import {chatLink} from '../../lib/chat';
import {browserAvailable,openBrowser} from '../../platform/browser';
import {Button} from '../../ui/v7/Controls';
import {Sheet} from '../../ui/v7/Sheet';
import {recentSession} from '../../ui/v7/recentScope';
import {toast} from '../../ui/Toast';
import {openMiniBrowser,useMiniBrowserAvailable} from '../mini/browser';
import {resolveSearchIntent,startSearch,webSearchUrl} from './engine';
import {groupSearchRows,settledIdleRows,settledSearchRows} from './ranking';
import {canRememberSearchRow,readSearchHistory,rememberSearchRow,togglePinnedSearchRow} from './history';
import {runSearchCommand} from './commands';
import {browserSearchProviders,hasBrowserSearch,hasBrowserSuggestions,hasBrowserSearchSettings,openBrowserSearchSettings} from './browserProviders';
import type {SearchAction,SearchGroupName,SearchOptions,SearchRow,SearchScope} from './types';
import {actionBarEnabled} from './actionRegistry';
import {AttachmentRow,useIntake} from '../attachments/AttachmentRow';
import {attachDraft,draftFor} from './attachmentSlot';
import './lemma-bar.css';

const scopeNames:Record<SearchScope,string>={all:'All',study:'Study',life:'Life',web:'Web',lemma:'Lemma',money:'Money',browser:'Browser',tabs:'Tabs',ask:'Ask'};
const groupIcons={ 'Go to':Globe,Commands:Command,Answers:Calculator,Money:Wallet,Lemma:BookOpen,'Saved links':BookOpen,
 Browser:Globe,Web:Search,Ask:MessageCircle,Recents:History,Pinned:Pin };
const privateQueryKey=(query:string)=>query.trim().toLowerCase();
type BrowserAction=Extract<SearchAction,{type:'browser'|'web'}>;
const isBrowserAction=(action:SearchAction):action is BrowserAction=>action.type==='browser'||action.type==='web';
const browserUrl=(action:BrowserAction)=>action.type==='browser'?action.url:webSearchUrl(action.query);

function titleParts(title:string,query:string){
 const at=query?title.toLocaleLowerCase().indexOf(query.toLocaleLowerCase()):-1;
 return at<0?title:<>{title.slice(0,at)}<mark>{title.slice(at,at+query.length)}</mark>{title.slice(at+query.length)}</>;
}

/** OS-L44/45. All query state is in memory; the only persisted rows are owner-scoped device history. */
export default function LemmaBar({session,initial,moneyOnly=false,onPick,onClose,onNavigate,getLocation}:SearchProps&{session:string}){
 const intakeEnabled=actionBarEnabled()&&isFlagOn('fileIntake')&&!moneyOnly;
 const {draft:fileDraft}=useIntake(intakeEnabled,draftFor(initial));
 const [query,setQuery]=useState(initial?.query??'');
 const [scope,setScope]=useState<SearchScope>(initial?.universal?.scope??(moneyOnly?'money':'all'));
 const [expanded,setExpanded]=useState<ReadonlySet<SearchGroupName>>(()=>new Set(initial?.universal?.expanded));
 const [activeId,setActiveId]=useState<string|null>(initial?.activeId??null);
 const [error,setError]=useState(''),[historyRevision,setHistoryRevision]=useState(0);
 const [busy,setBusy]=useState(false),opening=useRef(false);
 const [resultMenu,setResultMenu]=useState<{row:SearchRow;trigger:HTMLButtonElement}|null>(null);
 const input=useRef<HTMLInputElement>(null),results=useRef<HTMLDivElement>(null);
 const longPress=useRef<{timer:ReturnType<typeof setTimeout>;x:number;y:number}|null>(null),handledPress=useRef<string|null>(null);
 const listId=useId();
 const client=useQueryClient();
 const privateQueries=useRef(new Set(initial?.universal?.privateMoney?[privateQueryKey(initial.query)]:[]));
 const home=useHome();
 const moneyEnabled=isFlagOn('money'),locked=useMoneyLocked(),revealed=useAmountsRevealed();
 // A first in-flight snapshot can identify bare payees before network search.
 // A locked, failed or paused Money feature must leave ordinary search usable.
 const money=useMoneySnapshot(moneyEnabled&&!locked);
 const hidden=(money.data?.settings.blurAmounts??true)&&!revealed;
 const waitingForMoney=moneyEnabled&&!locked&&!money.data&&money.isFetching;
 const browser=hasBrowserSearch(),suggestions=hasBrowserSuggestions(),searchSettings=hasBrowserSearchSettings();
 const miniAvailable=useMiniBrowserAvailable();
 const miniSearch=isFlagOn('miniBrowser')&&(miniAvailable||browserAvailable());
 const invest=isFlagOn('moneyInvest'),supplies=isFlagOn('moneySupplies'),chat=isFlagOn('moneyChat');
 const options=useMemo<SearchOptions>(()=>({scope,session,
  money:{enabled:moneyEnabled,locked,snapshot:moneyEnabled?money.data:undefined,hidden,invest,supplies,chat},
  providers:browserSearchProviders,webFirst:browser||suggestions,deferExternal:waitingForMoney,privateMoneyHint:privateQueries.current.has(privateQueryKey(query)),
 }),[scope,session,moneyEnabled,locked,money.data,hidden,invest,supplies,chat,browser,suggestions,waitingForMoney,query]);
 const intent=useMemo(()=>resolveSearchIntent(query,options),[query,options]);
 const intrinsicPrivate=useMemo(()=>resolveSearchIntent(intent.query,{...options,scope:'all',privateMoneyHint:false}).privateMoney,[intent.query,options]);
 const [result,setResult]=useState<{query:string;options:SearchOptions;rows:readonly SearchRow[]}|null>(null);
 const [completion,setCompletion]=useState<{query:string;options:SearchOptions;failed:boolean}|null>(null);
 const idleHistoryRevision=query.trim()?0:historyRevision;
 useEffect(()=>{
  if(intrinsicPrivate||options.privateMoneyHint){
   privateQueries.current.add(privateQueryKey(query));privateQueries.current.add(privateQueryKey(intent.query));
  }
  return startSearch(query,options,rows=>{
   if(session===recentSession())setResult({query,options,rows});
  },failed=>{if(session===recentSession())setCompletion({query,options,failed});});
 },[query,options,session,idleHistoryRevision,intrinsicPrivate,intent.query]);
 // Never display a previous query/account/lock's rows while the new effect is being installed.
 const settled=v12On()&&!moneyOnly;
 const idle=!query.trim();
 const rows=result?.query===query&&result.options===options?result.rows:[];
 const complete=completion?.query===query&&completion.options===options;
 const loading=settled&&(!complete||(!idle&&waitingForMoney)||(idle&&home.isPending&&!home.data));
 const unavailable=settled&&!loading&&((completion?.failed&&!rows.length)||(idle&&home.isError&&!home.data));
 const idleRows=settled&&idle?settledIdleRows(intent.scope,home.data?.due??0):[];
 const groups=groupSearchRows(settled?(loading||unavailable?[]:settledSearchRows([...idleRows,...rows])):rows,expanded);
 const list=groups.flatMap(group=>group.rows);
 const groupLabel=(name:SearchGroupName)=>settled&&idle?(name==='Lemma'?'In your study':name==='Commands'?'Do something':name==='Recents'?'Recent':name):name;
 const menu=miniSearch&&resultMenu&&list.includes(resultMenu.row)&&isBrowserAction(resultMenu.row.action)?
  {...resultMenu,url:browserUrl(resultMenu.row.action)}:null;
 const active=Math.max(0,list.findIndex(row=>row.id===activeId)),activeRow=list[active];
 const showMoneyStatus=moneyEnabled&&(intent.privateMoney||intent.scope==='money')&&(locked||!money.data);
 const pinned=useMemo(()=>new Set(readSearchHistory(session).pins.map(row=>row.id)),[session,historyRevision]);
 const chips:SearchScope[]=settled?['all','study','life','web']:['all','web','lemma',...(moneyEnabled?['money' as const]:[]),...(browser?['browser' as const]:[]),'ask'];
 if(intent.scope==='tabs'&&!chips.includes('tabs'))chips.splice(chips.length-1,0,'tabs');
 useLayoutEffect(()=>{input.current?.focus();},[]);
 useEffect(()=>()=>{clearTimeout(longPress.current?.timer);},[]);
 useEffect(()=>{
  const changed=()=>setHistoryRevision(value=>value+1);
  window.addEventListener('lemma:search-history-changed',changed);
  return()=>window.removeEventListener('lemma:search-history-changed',changed);
 },[]);

 function snapshot(id=activeId):SearchSnapshot{const saved:SearchSnapshot={query,activeId:id,expanded:[],
  universal:{scope,expanded:[...expanded],...((intrinsicPrivate||options.privateMoneyHint)?{privateMoney:true}:{})}};
  return intakeEnabled?attachDraft(saved,fileDraft):saved;}
 function navigateRow(row:SearchRow,to:string,state?:Record<string,unknown>){
  const item:SearchItem={id:row.id,group:to.startsWith('/settings')?'Settings':row.group==='Money'?'Money':'Actions',title:row.title,parent:row.subtitle,to};
  if(state)onPick(item,snapshot(row.id),state);else onPick(item,snapshot(row.id));
 }
 function updateQuery(value:string){
  cancelPress();setResultMenu(null);
  setQuery(value);setActiveId(null);setExpanded(new Set());setError('');
  if(results.current)results.current.scrollTop=0;
 }
 function chooseScope(next:SearchScope){
  cancelPress();setResultMenu(null);
  // Clearing a prefixed chip must also clear the textual prefix, so it truly returns to All.
  if(intent.prefix)updateQuery(intent.query);
  setScope(next);setActiveId(null);setExpanded(new Set());setError('');
 }
 function pin(row:SearchRow){
  if(session!==recentSession()||!canRememberSearchRow(row))return;
  togglePinnedSearchRow(row,session);setHistoryRevision(value=>value+1);
  toast(pinned.has(row.id)?'Removed from pinned search':'Pinned on this device');
 }
 function cancelPress(){
  clearTimeout(longPress.current?.timer);longPress.current=null;
 }
 function showResultActions(row:SearchRow,trigger:HTMLButtonElement){
  if(session!==recentSession())return;
  if(miniSearch&&isBrowserAction(row.action))setResultMenu({row,trigger});
  else pin(row);
 }
 function beginPress(event:PointerEvent<HTMLButtonElement>,row:SearchRow){
  cancelPress();handledPress.current=null;
  if(event.button!==0||!(canRememberSearchRow(row)||miniSearch&&isBrowserAction(row.action)))return;
  const {currentTarget:trigger,clientX:x,clientY:y}=event;
  const timer=setTimeout(()=>{longPress.current=null;handledPress.current=row.id;showResultActions(row,trigger);},500);
  longPress.current={timer,x,y};
 }
 async function browse(url:string,explicitMini:boolean){
  let parsed:URL;
  try{parsed=new URL(url);}catch{throw new Error('This link is not a valid web address.');}
  if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)throw new Error('This link is not a supported web address.');
  // Open synchronously on the website to retain the user's popup activation.
  if(!miniSearch&&!browserAvailable()){window.open(parsed.href,'_blank','noopener,noreferrer');return true;}
  const opened=miniSearch?await openMiniBrowser({url:parsed.href,from:'search',...(explicitMini?{mode:'float'}:{})}):await openBrowser(parsed.href);
  if(session!==recentSession()||opened==='cancelled')return false;
  if(opened==='unsupported')window.open(parsed.href,'_blank','noopener,noreferrer');
  else if(opened!=='opened')throw new Error('Couldn’t open the browser. Try again.');
  return true;
 }
 async function activate(row:SearchRow,explicitMini=false){
  if(session!==recentSession()||opening.current)return;
  if(settled&&idle&&row.id==='idle-ask'){chooseScope('ask');input.current?.focus();return;}
  if(settled&&idle&&row.id==='idle-web'){chooseScope('web');input.current?.focus();return;}
  setActiveId(row.id);setError('');setResultMenu(null);
  const action=row.action;
  if(action.type==='command'&&!action.preview.execute)return;
  opening.current=true;setBusy(true);
  try{
   if(action.type==='navigate')navigateRow(row,action.to,action.state);
   else if(isBrowserAction(action)){
    if(!await browse(browserUrl(action),explicitMini))return;
   }
   else if(action.type==='ask')window.open(chatLink('claude',action.query),'_blank','noopener,noreferrer');
   else if(action.type==='copy'){
    if(!navigator.clipboard?.writeText)throw new Error('Copy is unavailable in this browser.');
    await navigator.clipboard.writeText(action.text);toast('Copied answer');
   }else if(action.type==='command'){
    const outcome=await runSearchCommand(action.preview,{
     getLocation:getLocation??(()=>'/'),
     navigate:(to,options)=>{
      if(session!==recentSession())return;
      if(options?.replace&&onNavigate)onNavigate(to,options);else navigateRow(row,to,options?.state);
     },
     invalidate:keys=>{for(const key of keys)void client.invalidateQueries({queryKey:[key]});},
    });
    if(session===recentSession()){
     // The app-level Undo toast must be outside a closed modal to be reachable.
     onClose?.();
     toast(outcome.message,{action:{label:'Undo',onClick:async()=>{
      if(session!==recentSession())return;
      try{await outcome.undo();toast('Undone');}catch{toast('Could not undo this change.',{tone:'danger'});}
     }},duration:8000});
    }
   }
   if(session===recentSession()){
    rememberSearchRow(row,session);setHistoryRevision(value=>value+1);
   }
  }catch(failure){if(session===recentSession())setError(failure instanceof Error?failure.message:'Could not open this result.');}
  finally{opening.current=false;setBusy(false);}
 }
 function searchWeb(explicitMini=false){
  // Always use the field's text, including in a scoped search, never a selected suggestion.
  if(intent.privateMoney){setError('Money searches stay on this device.');return;}
  if(options.deferExternal){setError('Money search is still preparing. Try again shortly.');return;}
  if(!intent.query)return;
  void activate({id:'search-web',group:'Web',title:'Search the web',score:0,remember:false,action:{type:'web',query:intent.query}},explicitMini);
 }
 const option=(row:SearchRow,index:number)=>{
  const Icon=groupIcons[row.group];
  const disabled=row.action.type==='command'&&!row.action.preview.execute;
  return <button type="button" key={row.id} id={listId+'-'+index} role="option" tabIndex={-1}
   aria-selected={index===active} aria-disabled={disabled||undefined} data-active={index===active?'true':'false'}
   aria-keyshortcuts={miniSearch&&isBrowserAction(row.action)?'Alt+Enter':undefined}
   aria-label={[row.intent&&row.group==='Money'?'Money answer':row.group==='Answers'?'Answer':undefined,row.title,row.subtitle,row.trailing].filter(Boolean).join(': ')}
   className={'lemma-bar-row'+(row.intent?' lemma-bar-answer':'')} data-group={row.group}
   onPointerDown={event=>beginPress(event,row)} onPointerUp={cancelPress} onPointerCancel={cancelPress}
   onPointerLeave={cancelPress} onPointerMove={event=>{
    const press=longPress.current;
    if(miniSearch&&press&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>10)cancelPress();
    if(event.pointerType==='mouse')setActiveId(row.id);
   }}
   onContextMenu={event=>{event.preventDefault();cancelPress();showResultActions(row,event.currentTarget);}}
   onMouseDown={event=>event.preventDefault()} onClick={()=>{
    if(handledPress.current===row.id){handledPress.current=null;return;}
    void activate(row);
   }}>
   <Icon aria-hidden="true"/>
   <span className="lemma-bar-row-copy"><span className="lemma-bar-title">{titleParts(row.title,intent.query)}</span>
    {row.subtitle&&<span className="lemma-bar-secondary">{row.subtitle}</span>}</span>
   {pinned.has(row.id)&&<Pin className="lemma-bar-pin" aria-label="Pinned"/>}
   <span className="lemma-bar-action">{row.trailing??'Open'}<ArrowUpRight aria-hidden="true"/></span>
  </button>;
 };
 let cursor=0;
 return <section className={'lemma-bar'+(settled?' lemma-bar-settled':'')} aria-label="Lemma search">
  <div className="lemma-bar-entry">
   <div className="lemma-bar-field-wrap"><Search aria-hidden="true"/><input ref={input} data-v7-autofocus="true" type="search" role="combobox" className="lemma-bar-field"
    aria-label="Search" aria-autocomplete="list" aria-expanded={list.length>0} aria-controls={listId}
    aria-activedescendant={activeRow?listId+'-'+active:undefined} autoComplete="off" autoCorrect="off" spellCheck={false}
    enterKeyHint={intent.kind==='url'?'go':'search'} placeholder={settled&&intent.scope==='ask'?'Ask Claude…':'Search, ask or type a command'} value={query}
    onChange={event=>updateQuery(event.target.value)} onKeyDown={event=>{
     if(event.key==='Escape'){if(onClose){event.preventDefault();event.stopPropagation();onClose();}return;}
     if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();searchWeb();return;}
     if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      if(!list.length)return;event.preventDefault();
      const index=Math.max(0,Math.min(list.length-1,active+(event.key==='ArrowDown'?1:-1)));
      setActiveId(list[index].id);
      document.getElementById(listId+'-'+index)?.scrollIntoView?.({block:'nearest'});
     }else if(event.key==='Enter'&&activeRow){
      event.preventDefault();
      // Ask is a footer during the brief first-result merge. A default Search keystroke must not select that handoff.
      if(activeId===null&&activeRow.group==='Ask'&&intent.scope==='all'&&intent.kind==='text')searchWeb(event.altKey);
      else void activate(activeRow,event.altKey);
     }
    }}/>{query&&<button className="lemma-bar-clear" type="button" tabIndex={-1} aria-label="Clear query" onClick={()=>{updateQuery('');input.current?.focus();}}><X aria-hidden="true"/></button>}</div>
   <div className="lemma-bar-scopes" role="group" aria-label="Search scopes">
    {chips.map(chip=><button key={chip} type="button" aria-pressed={intent.scope===chip} onClick={()=>chooseScope(chip)}>
     {intent.scope===chip&&<Check aria-hidden="true"/>}{scopeNames[chip]}</button>)}
   </div>
  </div>
  {error&&<p role="alert" className="lemma-bar-error">{error}</p>}
  <div ref={results} className="lemma-bar-results" aria-busy={loading||busy||Boolean(waitingForMoney&&intent.query)}>
   {intakeEnabled&&<AttachmentRow draft={fileDraft} disabled={busy} locked={locked}
    onNavigate={to=>navigateRow({id:'attachment-destination',group:'Lemma',title:'Use files in…',score:0,action:{type:'navigate',to}},to)}/>}
   {loading&&<div className="lemma-bar-loading" aria-hidden="true">{Array.from({length:4},(_,index)=><div key={index}><span/><span/></div>)}</div>}
   {unavailable&&<p className="lemma-bar-error" role="alert">Could not load search results. Change the query to try again.</p>}
   <div id={listId} role="listbox" aria-label="Search results">
    {groups.map(group=><div key={group.id} role="group" aria-label={group.continued ? groupLabel(group.name)+' continued' : groupLabel(group.name)+', '+group.total+(group.total===1?' result':' results')} className="lemma-bar-group">
     {!group.continued&&<h3 className="lemma-bar-group-name" aria-hidden="true">{groupLabel(group.name)}<span>{group.total}</span></h3>}
     {group.rows.map(row=>option(row,cursor++))}
     {group.showAll&&<button type="button" className="lemma-bar-show-all" onClick={()=>setExpanded(previous=>new Set([...previous,group.name]))}>Show all {group.total}</button>}
    </div>)}
   </div>
   {!loading&&(showMoneyStatus||(waitingForMoney&&intent.query&&intent.scope!=='browser'&&intent.scope!=='tabs'))&&<p role={settled?undefined:'status'} className="v7-meta">
    {locked?'Unlock Money to see Money results.':waitingForMoney?'Preparing private Money search…':'Money could not be loaded.'}
    {showMoneyStatus&&!locked&&!waitingForMoney&&<button type="button" onClick={()=>{void money.refetch();}}>Try again</button>}
   </p>}
   {idle&&!settled&&<button type="button" className="lemma-bar-suggestion" onClick={()=>navigateRow({id:'suggestion',group:'Lemma',title:(home.data?.due??0)>0?'Start review':'Open your study paths',score:0,action:{type:'navigate',to:(home.data?.due??0)>0?'/review':'/projects'}},(home.data?.due??0)>0?'/review':'/projects')}>
    {(home.data?.due??0)>0?home.data!.due+' reviews due · Start':'Open your study paths'}<ArrowUpRight aria-hidden="true"/>
   </button>}
  </div>
  <footer className="lemma-bar-footer"><p>Try: <code>/timer 25</code> · spent on travel this month · <code>@tabs</code></p>
   {searchSettings&&<button type="button" onClick={()=>{void openBrowserSearchSettings();}}>Search settings</button>}
  </footer>
  {menu&&<Sheet open title="Web result" onClose={()=>setResultMenu(null)} returnTarget={()=>menu.trigger}>
   <p style={{overflowWrap:'anywhere'}}>{menu.url}</p>
   <Button aria-keyshortcuts="Alt+Enter" onClick={()=>{void activate(menu.row,true);}}>Open in mini browser</Button>
   {canRememberSearchRow(menu.row)&&<Button onClick={()=>{pin(menu.row);setResultMenu(null);}}>
    {pinned.has(menu.row.id)?'Unpin result':'Pin result'}
   </Button>}
  </Sheet>}
  <span className="v7-sr-only" role="status" aria-live="polite">{loading?'Loading search':unavailable?'Search unavailable':settled&&!list.length?'No results':list.length+' '+(list.length===1?'result':'results')}</span>
 </section>;
}
