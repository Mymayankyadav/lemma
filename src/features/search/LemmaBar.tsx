import {lazy,Suspense,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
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
import {recentSession,recentSessionForMountedView} from '../../ui/v7/recentScope';
import {toast} from '../../ui/Toast';
import {openMiniBrowser,useMiniBrowserAvailable} from '../mini/browser';
import {resolveSearchIntent,startSearch,webSearchUrl} from './engine';
import {groupSearchRows,settledIdleRows,settledSearchRows} from './ranking';
import {canRememberSearchRow,readSearchHistory,rememberSearchRow,togglePinnedSearchRow} from './history';
import {runSearchCommand} from './commands';
import {browserSearchProviders,hasBrowserSearch,hasBrowserSuggestions,hasBrowserSearchSettings,openBrowserSearchSettings} from './browserProviders';
import type {SearchAction,SearchGroupName,SearchOptions,SearchRow,SearchScope} from './types';
import {actionBarEnabled,matchAction} from './actionRegistry';
import {namesRoutine,routineQuery} from './routineQuery';
import {ActionWidget,MoneyViewResult,widgetTopic} from './ActionWidget';
import {privateViewQuery,proposalEnabled,viewQuery} from '../../data/widgets/moneyChoices';
import {InlineCapture,UnsavedDrafts} from './InlineCapture';
import {continueDraft,leaveDraft,openDraft,type Draft} from './captureDraft';
import {Intake} from '../../data/attachments/intake';
import {ActionCard,ActionFrame,Examples,Now,useLocalAction} from './ActionCard';
import {NoResults} from '../../ui/v8/UniversalBarSlot';
import {useOnline} from '../../ui/v7/savedCopy';
import './actionBar.css';
import {useIntake} from '../attachments/AttachmentRow';
import {ReviewAttachments} from '../attachments/ReviewAttachments';
import {useSearchBills} from './useSearchBills';
import {PlanRequest} from './AgentReview';
import {attachDraft,draftFor} from './attachmentSlot';
import './lemma-bar.css';

const ActionWorkflow=lazy(()=>import('./ActionWorkflow').then(m=>({default:m.ActionWorkflow})));
type SubmittedSearch={session:string;query:string;scope:SearchScope;selected:string};
// One shared empty list: a new array on each render would restart the search on every render.
const noPaths:NonNullable<SearchOptions['onDevicePaths']>=[];
const positions = new WeakMap<SearchSnapshot,{start:number;end:number;scroll:number;visit:string;submitted?:SubmittedSearch}>();
const scopeNames:Record<SearchScope,string>={all:'All',study:'Study',life:'Life',web:'Web',lemma:'Lemma',money:'Money',browser:'Browser',tabs:'Tabs',ask:'Ask'};
const groupIcons={ 'Go to':Globe,Commands:Command,Answers:Calculator,Money:Wallet,Lemma:BookOpen,'Saved links':BookOpen,
 Browser:Globe,Web:Search,Ask:MessageCircle,Recents:History,Pinned:Pin };
// Commands that only open a screen are rows. Every other command writes and keeps its own button.
const openingCommands:readonly string[]=['read','settings','research'];
/** Effect class none: open a place or an address, or copy an answer. Web and Ask rows send the text away. */
function opensOnEnter({action}:SearchRow){
 if(action.type==='command')return !!action.preview.execute&&openingCommands.includes(action.preview.id);
 return action.type==='navigate'||action.type==='browser'||action.type==='copy';
}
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
 const enhanced=actionBarEnabled()&&!moneyOnly;
 const online=useOnline();
 const captureOrigin=useRef('');
 const composing=useRef(false);
 const [composition,setComposition]=useState<string|null>(null);
 const [submitted,setSubmitted]=useState(()=>{
  // Only an actual Back visit may repeat an explicitly submitted account search.
  const prior=enhanced&&initial?positions.get(initial)?.submitted:undefined;
  return !!(prior&&initial&&prior.session===session&&session===recentSession()&&
    prior.query===initial.query&&prior.scope===initial.universal?.scope&&
    prior.selected===initial.activeId&&!initial.universal?.privateMoney);
 });
 const intakeEnabled=enhanced&&isFlagOn('fileIntake');
 const {draft:fileDraft,state:selection,setDraft:setFileDraft}=useIntake(intakeEnabled,draftFor(initial));
 // Drafts belong to the restored owner too, before the sign-in is confirmed.
 const [owner]=useState(recentSessionForMountedView);
 const [visit]=useState(()=>initial&&positions.get(initial)?.visit||crypto.randomUUID());
 const attachmentRefs=useMemo(()=>intakeEnabled?selection.items.map(item=>item.ref):[],[selection.items,intakeEnabled]);
 const [query,setQuery]=useState(initial?.query??'');
 const queryRevision=useRef(1);
 const revision=queryRevision.current;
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
 const {bills,loading:billsLoading}=useSearchBills(moneyEnabled?money.data:undefined,locked);
 const waitingForMoney=moneyEnabled&&!locked&&(!money.data&&money.isFetching||billsLoading);
 const browser=hasBrowserSearch(),suggestions=hasBrowserSuggestions(),searchSettings=hasBrowserSearchSettings();
 const miniAvailable=useMiniBrowserAvailable();
 const miniSearch=isFlagOn('miniBrowser')&&(miniAvailable||browserAvailable());
 const invest=isFlagOn('moneyInvest'),supplies=isFlagOn('moneySupplies'),chat=isFlagOn('moneyChat');
 const viewRequest=actionBarEnabled()&&(!moneyOnly||scope==='money')&&proposalEnabled()&&viewQuery(query,scope);
 const devicePaths=enhanced&&!submitted?(home.data?.projects??noPaths):undefined;
 const options=useMemo<SearchOptions>(()=>({scope,session,
  money:{enabled:moneyEnabled,locked,snapshot:moneyEnabled?money.data:undefined,bills,hidden,invest,supplies,chat},
  providers:enhanced?browserSearchProviders.filter(p=>p.localOnly):browserSearchProviders,
  onDevicePaths:devicePaths,webFirst:browser||suggestions,deferExternal:waitingForMoney,privateMoneyHint:viewRequest&&privateViewQuery(query,scope)||privateQueries.current.has(privateQueryKey(query)),
 }),[scope,session,moneyEnabled,locked,money.data,bills,hidden,invest,supplies,chat,browser,suggestions,waitingForMoney,query,enhanced,devicePaths,viewRequest]);
 const intent=useMemo(()=>resolveSearchIntent(query,options),[query,options]);
 // A refreshed Money snapshot rebuilds the options. The same request must keep its card and any open editor.
 const matched=useMemo(()=>enhanced?matchAction(query,options):null,[enhanced,query,options]);
 const matchedKey=JSON.stringify(matched);
 const localIntent=useMemo(()=>matched,[matchedKey]);
 const routine=useMemo(()=>enhanced?routineQuery(intent.query,intent.scope,intent.privateMoney):null,
  [enhanced,intent.query,intent.scope,intent.privateMoney]);
 const resultTopic=enhanced?widgetTopic(intent.query,intent.scope,intent.privateMoney):null;
 const resultKey=useMemo(()=>crypto.randomUUID(),[query,scope,session]);
 const [routineFound,setRoutineFound]=useState(''),[refused,setRefused]=useState('');
 const drafting=enhanced&&localIntent?.kind==='capture';
 // A result or a file destination was opened from here. Back returns to this visit.
 const opened=useRef(false),handed=useRef(false);
 /** The draft in the bar keeps its own text and files when the request changes or Search ends. */
 const leave=(closing=false,text=query,request=localIntent,files:Intake|null=intakeEnabled?fileDraft:null)=>enhanced&&leaveDraft({
  session:owner,visit,query:text,closing,away:opened.current,handed:handed.current,intake:files??undefined,
  capture:request?.kind==='capture'?{kind:request.captureKind,text:request.text}:undefined});
 const close=useRef(()=>{});
 close.current=()=>{
  // The keyboard may still compose the last word. It is part of the request.
  if(enhanced&&composition!==null&&composition!==query)
   leave(true,composition,matchAction(composition,options),leave()?null:undefined);
  else leave(true);
 };
 useEffect(()=>{
  if(enhanced)continueDraft({session:owner,query:initial?.query??'',intake:intakeEnabled?fileDraft:undefined});
  return ()=>{close.current();};
 },[]);
 const proposal=useLocalAction({intent:localIntent,session,scope,paths:home.data?.projects,attachmentRefs});
 const intrinsicPrivate=useMemo(()=>resolveSearchIntent(intent.query,{...options,scope:'all',privateMoneyHint:false}).privateMoney,[intent.query,options]);
 const [result,setResult]=useState<{query:string;options:SearchOptions;rows:readonly SearchRow[]}|null>(null);
 const [completion,setCompletion]=useState<{query:string;options:SearchOptions;failed:boolean}|null>(null);
 const idleHistoryRevision=query.trim()?0:historyRevision;
 useEffect(()=>{
  if(intrinsicPrivate||options.privateMoneyHint){
   privateQueries.current.add(privateQueryKey(query));privateQueries.current.add(privateQueryKey(intent.query));
  }
  if(drafting){
   setResult({query,options,rows:[]});setCompletion({query,options,failed:false});return;
  }
  return startSearch(query,options,rows=>{
   if(session===recentSession())setResult({query,options,rows});
  },failed=>{if(session===recentSession())setCompletion({query,options,failed});});
 },[query,options,session,idleHistoryRevision,intrinsicPrivate,intent.query,drafting]);
 // Never display a previous query/account/lock's rows while the new effect is being installed.
 const settled=v12On()&&!moneyOnly;
 const idle=!query.trim();
 const allRows=result?.query===query&&result.options===options?result.rows:[];
 const buttons=enhanced?allRows.filter(row=>row.action.type==='command'&&row.action.preview.execute&&
  !openingCommands.includes(row.action.preview.id)):[];
 const rows=buttons.length?allRows.filter(row=>!buttons.includes(row)):allRows;
 const complete=completion?.query===query&&completion.options===options;
 const loading=settled&&(!complete||(!idle&&waitingForMoney)||(idle&&home.isPending&&!home.data));
 const unavailable=settled&&!loading&&((completion?.failed&&!rows.length)||(idle&&home.isError&&!home.data));
 const idleRows=settled&&idle?settledIdleRows(intent.scope,home.data?.due??0):[];
 const typed=enhanced&&intent.scope==='all'&&!intent.privateMoney;
 const resultsWithoutAsk=rows.filter(row=>row.group!=='Ask');
 const quietRoutine=routine?.kind==='saved'&&!namesRoutine(intent.query);
 const card=!!proposal||viewRequest&&!locked||!!routine&&(!quietRoutine||routineFound===resultKey);
 // Drop only a path that the card opens. A card that refuses opens none.
 const onCard=proposal&&proposal.result.kind!=='Unavailable'&&refused!==proposal.request.invocationId?
  proposal.request.projects().map(id=>'lemma:project:'+id):[];
 const alternatives=resultsWithoutAsk.filter(row=>!onCard.includes(row.id));
 const ask=rows.filter(row=>row.group==='Ask');
 const visible=typed?(drafting?[]:idle?rows.filter(row=>row.action.type==='navigate').slice(0,3):
    card?[...alternatives.slice(0,3),...ask]:rows):settled?(loading||unavailable?[]:settledSearchRows([...idleRows,...rows])):rows;
 const groups=groupSearchRows(visible,expanded);
 const list=groups.flatMap(group=>group.rows);
 const groupLabel=(name:SearchGroupName)=>typed&&idle?'Recent':settled&&idle?(name==='Lemma'?'In your study':name==='Commands'?'Do something':name==='Recents'?'Recent':name):name;
 const menu=miniSearch&&resultMenu&&list.includes(resultMenu.row)&&isBrowserAction(resultMenu.row.action)?
  {...resultMenu,url:browserUrl(resultMenu.row.action)}:null;
 const active=Math.max(0,list.findIndex(row=>row.id===activeId)),activeRow=list[active];
 const showMoneyStatus=moneyEnabled&&(intent.privateMoney||intent.scope==='money')&&(locked||!money.data);
 const pinned=useMemo(()=>new Set(readSearchHistory(session).pins.map(row=>row.id)),[session,historyRevision]);
 const chips:SearchScope[]=settled?['all','study','life','web']:['all','web','lemma',...(moneyEnabled?['money' as const]:[]),...(browser?['browser' as const]:[]),'ask'];
 if(intent.scope==='tabs'&&!chips.includes('tabs'))chips.splice(chips.length-1,0,'tabs');
 const restore=useRef(enhanced&&initial?positions.get(initial):undefined);
 useLayoutEffect(()=>{
  const field=input.current;field?.focus();
  if(field&&restore.current)field.setSelectionRange(restore.current.start,restore.current.end);
 },[]);
 useLayoutEffect(()=>{
  if(restore.current&&results.current&&complete&&!loading){
   results.current.scrollTop=restore.current.scroll;restore.current=undefined;
  }
 },[complete,loading]);
 useEffect(()=>()=>{clearTimeout(longPress.current?.timer);},[]);
 useEffect(()=>{
  const changed=()=>setHistoryRevision(value=>value+1);
  window.addEventListener('lemma:search-history-changed',changed);
  return()=>window.removeEventListener('lemma:search-history-changed',changed);
 },[]);

 function snapshot(id=activeId):SearchSnapshot{const saved:SearchSnapshot={query,activeId:id,expanded:[],
  universal:{scope,expanded:[...expanded],...((intrinsicPrivate||options.privateMoneyHint)?{privateMoney:true}:{})}};
  if(enhanced)positions.set(saved,{
   start:input.current?.selectionStart??query.length,end:input.current?.selectionEnd??query.length,
   scroll:results.current?.scrollTop??0,visit,
   submitted:submitted&&id?.startsWith('lemma:')&&!intent.privateMoney&&!intrinsicPrivate&&!options.privateMoneyHint
    ?{query,scope,session,selected:id}:undefined,
  });
  return intakeEnabled?attachDraft(saved,fileDraft):saved;}
 function navigateLocal(to:string,title:string,subtitle?:string){
  if(session!==recentSession())return;
  opened.current=true;
  onPick({id:'local-destination',title,parent:subtitle,group:'Actions',to},snapshot());
 }
 function capture(text=''){
  if(drafting)return;
  captureOrigin.current=query;setScope('all');
  updateQuery('note '+text);
  input.current?.focus();
 }
 function navigateRow(row:SearchRow,to:string,state?:Record<string,unknown>){
  opened.current=true;
  const item:SearchItem={id:row.id,group:to.startsWith('/settings')?'Settings':row.group==='Money'?'Money':'Actions',title:row.title,parent:row.subtitle,to};
  if(state)onPick(item,snapshot(row.id),state);else onPick(item,snapshot(row.id));
 }
 function updateQuery(value:string){
  if(value!==query&&leave()&&intakeEnabled)setFileDraft(new Intake());
  queryRevision.current++;
  cancelPress();setResultMenu(null);restore.current=undefined;
  setSubmitted(false);setQuery(value);setActiveId(null);setExpanded(new Set());setError('');
  if(results.current)results.current.scrollTop=0;
 }
 function resume(draft:Draft){
  leave(true);
  captureOrigin.current='';
  const files=openDraft(draft);
  updateQuery(draft.query);
  if(intakeEnabled)setFileDraft(files);
  input.current?.focus();
 }
 function chooseScope(next:SearchScope){
  if(!intent.prefix&&next!==scope)queryRevision.current++;
  cancelPress();setResultMenu(null);
  // Clearing a prefixed chip must also clear the textual prefix, so it truly returns to All.
  if(intent.prefix)updateQuery(intent.query);
  setSubmitted(false);setScope(next);setActiveId(null);setExpanded(new Set());setError('');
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
  if(drafting)return;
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
 return <section className={'lemma-bar'+(settled?' lemma-bar-settled':'')+(enhanced?' lemma-bar-actions':'')} aria-label="Lemma search">
  <div className="lemma-bar-entry">
   <div className="lemma-bar-field-wrap"><Search aria-hidden="true"/><input ref={input} data-v7-autofocus="true" type="search" role="combobox" className="lemma-bar-field" readOnly={drafting&&busy}
    aria-label="Search" aria-autocomplete="list" aria-expanded={list.length>0} aria-controls={listId}
    aria-activedescendant={activeRow?listId+'-'+active:undefined} autoComplete="off" autoCorrect="off" spellCheck={false}
    enterKeyHint={intent.kind==='url'?'go':'search'} placeholder={enhanced?'Search or ask Lemma…':settled&&intent.scope==='ask'?'Ask Claude…':'Search, ask or type a command'} value={composition??query}
    onCompositionStart={()=>{if(enhanced)composing.current=true;}}
    onCompositionEnd={event=>{if(enhanced){composing.current=false;setComposition(null);updateQuery(event.currentTarget.value);}}}
    onChange={event=>composing.current?setComposition(event.target.value):updateQuery(event.target.value)} onKeyDown={event=>{
     if(enhanced&&(composing.current||event.nativeEvent.isComposing))return;
     if(event.key==='Escape'){if(onClose){event.preventDefault();event.stopPropagation();onClose();}return;}
     if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();searchWeb();return;}
     if(enhanced&&event.key==='Enter'){
      event.preventDefault();
      if(drafting)return;
      if(activeId===null&&localIntent?.kind==='find'&&localIntent.explicit){
       results.current?.querySelector<HTMLButtonElement>('[data-action-open]')?.click();
      }else if(activeRow&&(activeId!==null||intent.kind!=='text')&&opensOnEnter(activeRow))void activate(activeRow,event.altKey);
      else if(!proposal&&intent.kind==='text'&&!intent.privateMoney)setSubmitted(true);
      return;
     }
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
    }}/>{query&&<button className="lemma-bar-clear" type="button" tabIndex={-1} aria-label="Clear query" disabled={drafting&&busy} onClick={()=>{updateQuery('');input.current?.focus();}}><X aria-hidden="true"/></button>}</div>
   {enhanced&&!drafting&&<Button variant="ghost" onClick={()=>capture()}>Capture</Button>}
   {!drafting&&<div className="lemma-bar-scopes" role="group" aria-label="Search scopes">
    {chips.map(chip=><button key={chip} type="button" aria-pressed={intent.scope===chip} onClick={()=>chooseScope(chip)}>
     {intent.scope===chip&&<Check aria-hidden="true"/>}{scopeNames[chip]}</button>)}
   </div>}
  </div>
  {enhanced&&!online&&<p role="status" className="bar-offline">Offline · Showing results on this device</p>}
  {error&&<p role="alert" className="lemma-bar-error">{error}</p>}
  <div ref={results} className="lemma-bar-results" aria-busy={loading||busy||Boolean(waitingForMoney&&intent.query)}>
   {buttons.map(row=><div key={row.id} className="bar-action-card v7-card">
    <p>{row.subtitle}</p><Button disabled={busy} onClick={()=>void activate(row)}>{row.title}</Button>
   </div>)}
   {typed&&idle&&<UnsavedDrafts session={owner} resume={resume}/>}
   {typed&&idle&&<Now navigate={navigateLocal}/>}
   {proposal&&(proposal.result.kind==='CaptureDraft'?<InlineCapture key={JSON.stringify([session,scope,query,fileDraft.draftId])}
    session={owner} visit={visit} query={query} request={proposal.request} result={proposal.result} intake={intakeEnabled?fileDraft:undefined}
    busyChanged={setBusy} reviewCapture={proposal.reviewCapture} finish={()=>{
     updateQuery(captureOrigin.current);captureOrigin.current='';input.current?.focus();
    }}/>:<ActionCard key={proposal.request.invocationId} proposal={proposal} navigate={navigateLocal}
     refused={()=>setRefused(proposal.request.invocationId)}/>)}
   {enhanced&&online&&!drafting&&!intent.privateMoney&&!intrinsicPrivate&&!options.privateMoneyHint&&!waitingForMoney&&
    (intent.scope==='ask'||typed&&intent.kind==='text'&&(proposal||submitted))&&
    <PlanRequest key={revision} revision={revision}
      request={{current:()=>session===recentSession()&&queryRevision.current===revision&&(!proposal||proposal.request.current())}}
      frame={button=><ActionFrame kind="Workflow" title="Review a plan" subtitle="Choose exactly what to share.">{button}</ActionFrame>}
      setup={()=>navigateLocal('/settings?section=integrations','Connect a workspace')}/>}
   {routine&&!drafting&&!proposal&&<Suspense fallback={quietRoutine?null:<p role="status">Checking saved routines…</p>}>
    <ActionWorkflow key={resultKey} request={routine} navigate={navigateLocal} quiet={quietRoutine} found={()=>setRoutineFound(resultKey)}/>
   </Suspense>}
   {viewRequest&&!drafting&&!proposal&&!locked&&<MoneyViewResult key={resultKey}
    initialQuery={query} snapshot={money.data} masked={hidden}/>}
   {!viewRequest&&resultTopic&&!drafting&&!proposal&&<ActionWidget key={resultKey} topic={resultTopic}
    masked={hidden||locked} navigate={navigateLocal}/>}
   {intakeEnabled&&<ReviewAttachments draft={fileDraft} disabled={busy} locked={locked}
    onNavigate={to=>{handed.current=true;navigateLocal(to,'Use files in…');}} onCapture={drafting?undefined:()=>capture(query)}/>}
   {loading&&!proposal&&!typed&&<div className="lemma-bar-loading" aria-hidden="true">{Array.from({length:4},(_,index)=><div key={index}><span/><span/></div>)}</div>}
   {unavailable&&<p className="lemma-bar-error" role="alert">Could not load search results. Change the query to try again.</p>}
   {typed&&card&&alternatives.length>0&&<h3 className="lemma-bar-group-name">Alternatives</h3>}
   {typed&&!idle&&complete&&!card&&!drafting&&!resultTopic&&intent.kind==='text'&&resultsWithoutAsk.every(row=>row.group==='Web')&&
    <NoResults query={query} onCapture={()=>capture(query)}/>}
   <div id={listId} role="listbox" aria-label="Search results">
    {groups.map(group=><div key={group.id} role="group" aria-label={group.continued ? groupLabel(group.name)+' continued' : groupLabel(group.name)+', '+group.total+(group.total===1?' result':' results')} className="lemma-bar-group">
     {!group.continued&&!(typed&&card)&&<h3 className="lemma-bar-group-name" aria-hidden="true">{groupLabel(group.name)}<span>{group.total}</span></h3>}
     {group.rows.map(row=>option(row,cursor++))}
     {group.showAll&&<button type="button" className="lemma-bar-show-all" onClick={()=>setExpanded(previous=>new Set([...previous,group.name]))}>Show all {group.total}</button>}
    </div>)}
   </div>
   {typed&&idle&&<Examples paths={home.data?.projects??[]} fill={value=>{updateQuery(value);input.current?.focus();}}/>}
   {!loading&&(showMoneyStatus||(waitingForMoney&&intent.query&&intent.scope!=='browser'&&intent.scope!=='tabs'))&&<p role={settled?undefined:'status'} className="v7-meta">
    {locked?enhanced?'Unlock Money to see results':'Unlock Money to see Money results.':waitingForMoney?'Preparing private Money search…':'Money could not be loaded.'}
    {showMoneyStatus&&!locked&&!waitingForMoney&&<button type="button" onClick={()=>{void money.refetch();}}>Try again</button>}
   </p>}
   {idle&&!settled&&!enhanced&&<button type="button" className="lemma-bar-suggestion" onClick={()=>navigateRow({id:'suggestion',group:'Lemma',title:(home.data?.due??0)>0?'Start review':'Open your study paths',score:0,action:{type:'navigate',to:(home.data?.due??0)>0?'/review':'/projects'}},(home.data?.due??0)>0?'/review':'/projects')}>
    {(home.data?.due??0)>0?home.data!.due+' reviews due · Start':'Open your study paths'}<ArrowUpRight aria-hidden="true"/>
   </button>}
  </div>
  {!enhanced&&<footer className="lemma-bar-footer"><p>Try: <code>/timer 25</code> · spent on travel this month · <code>@tabs</code></p>
   {searchSettings&&<button type="button" onClick={()=>{void openBrowserSearchSettings();}}>Search settings</button>}
  </footer>}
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
