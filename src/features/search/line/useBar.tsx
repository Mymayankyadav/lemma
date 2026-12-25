import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type MouseEvent,type ReactNode} from 'react';
import {useNavigate} from 'react-router';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {blank} from '../../../app/line/barText';
import type {LineInput} from '../../../app/line/BarHost';
import {done} from '../../../app/line/doneCard';
import {focusClock,useActiveFocus} from '../../../app/v7/focus';
import {Bar, type BarProps} from '../../../ui/line';
import {partMotion} from '../../../ui/line/motion';
import {dateOf,length} from '../../../ui/line/words';
import {ownerZone} from '../../../lib/format';
import {recentSession} from '../../../ui/v7/recentScope';
import {authGeneration,authOwner} from '../../../data/authBoundary';
import {getMode} from '../../../data/mode';
import {useHome} from '../../../data/hooks';
import {getStudyApi} from '../../../data/study';
import {useMoneySnapshot} from '../../../data/money/queries';
import {useMoneyLocked} from '../../money/appLock';
import {useAmountsRevealed} from '../../money/amountReveal';
import {useSearchBills} from '../useSearchBills';
import {isFlagOn} from '../../../flags';
import {useNativeVoice} from '../../../platform/voice';
import {browserAvailable,looksLikeBrowserSearchSecret,openBrowser} from '../../../platform/browser';
import {useReviewEstimate} from '../../review/v6/estimate';
import {libraryBooks,type LibraryData} from '../../reader/library/model';
import {actions,type Reading} from '../../../actions';
import {asksForUndo,readLastChange} from '../../../actions/undoLast';
import {examples} from '../../../actions/examples';
import {useLeft} from './left';
import {registerNotesReading} from './noteReadings';
import {useWaitingPanel} from './WaitingPanel';
import {moneyQuestion} from '../../../actions/questions';
import {accountWords} from '../../../actions/money';
import {useSay} from './Say';
import {useIntake} from '../../attachments/AttachmentRow';
import {addPicked,fileBarEnabled,nativePick,addLocal} from '../../../data/attachments/lineFiles';
import {webInputs,type Intake} from '../../../data/attachments/intake';
import {useFileWork} from './fileWork';
import {intendedUse} from './fileRows';
import {Files} from './Files';
import {Icon} from '../../../ui/line';
import {useAnswer} from './useAnswer';
import {useActionReading} from './actionReading';
import {readAmount} from '../../../actions/words';
import {mayEnter,run} from '../../../actions/run';
import type {KnownNames,LineSource} from '../../../actions/types';
import {resolveSearchIntent,startSearch,webSearchUrl} from '../engine';
import {looksLikeMoneyQuery} from '../intent';
import {browserSearchProviders} from '../browserProviders';
import {rememberBarLine,rememberSearchRow,pinnedAnswers} from '../history';
import type {SearchOptions} from '../types';
import {areaOf,carryOn,choices,mergeRows,results,type Area,type FoundModel,type IdleFacts,type Row} from './rows';
import {Panel} from './Panel';
import {usePageReading} from './Reading';
import {describePart,readForBar,type PreviewInput} from './readingWords';
import {Row as ReadingRow} from '../../../ui/line';
import {Found} from './Found';
import {Idle} from './Idle';
import {Ways} from './Ways';
import {useWays} from './useWays';
import {Sum,copyNumber} from './Sum';

const places = [{title:'Calendar',to:'/calendar'},{title:'Tasks',to:'/tasks'},{title:'Settings',to:'/settings'},
  {title:'Today',to:'/'},{title:'Life',to:'/life'},{title:'Tutor',to:'/study'},{title:'Web',to:'/browser'}];
const local = browserSearchProviders.filter(provider => provider.localOnly);

function useFacts(input:LineInput,scope:Area) {
  const {page,value} = input;
  const client = useQueryClient(), session = recentSession(), zone = ownerZone();
  const home = useHome().data;
  const lookingBack=value.open&&input.frame.tone!=='private'&&asksForUndo(value.text);
  const lastChangeQuery=useQuery({queryKey:['lastChange',session,authGeneration(),lookingBack],
    queryFn:()=>readLastChange(),enabled:lookingBack,gcTime:0,retry:false,meta:{persist:false}});
  const due = home?.due ?? 0;
  const minutes = useReviewEstimate(due);
  const {entry} = useActiveFocus();
  const tasks = useQuery({queryKey:['tasks','bar',session],queryFn:async () => (await import('../../planner/readTasks')).readTasks(),staleTime:15_000}).data;
  const [minute,tick]=useState(()=>Math.floor(Date.now()/60_000));
  useEffect(()=>{
    if (!value.open) return;
    const timer=window.setTimeout(()=>tick(Math.floor(Date.now()/60_000)),60_000-Date.now()%60_000);
    return ()=>window.clearTimeout(timer);
  },[value.open,minute]);
  const today = dateOf(Date.now(),zone);
  const blocks = useQuery({queryKey:['calendar','bar',session,today],staleTime:15_000,
    queryFn:() => getStudyApi().listCalendarBlocks({start:new Date(Date.now()-86400000).toISOString(),end:new Date(Date.now()+15*86400000).toISOString()})}).data;
  const locked = useMoneyLocked(), revealed = useAmountsRevealed(), enabled = isFlagOn('money');
  const snapshot = useMoneySnapshot(enabled && !locked);
  const {bills,loading} = useSearchBills(enabled ? snapshot.data : undefined,locked);
  const hidden = (snapshot.data?.settings.blurAmounts ?? true) && !revealed;
  const supplies = isFlagOn('moneySupplies');
  const money = !locked && enabled ? snapshot.data : undefined;
  const options = useMemo<SearchOptions>(() => ({
    scope,session,providers:local,onDevicePaths:home?.projects,
    deferExternal:enabled && !locked && (!snapshot.data && snapshot.isFetching || loading),
    money:{enabled,locked,hidden,snapshot:enabled ? snapshot.data : undefined,bills,supplies,
      invest:isFlagOn('moneyInvest'),chat:isFlagOn('moneyChat')},
  }),[scope,session,home,enabled,locked,snapshot.data,snapshot.isFetching,loading,hidden,bills,supplies]);
  const known = useMemo<KnownNames>(() => ({
    lastChange:lookingBack&&!lastChangeQuery.isFetching?lastChangeQuery.data:undefined,
    places,paths:home?.projects.filter(p => !p.deletion && !p.system && p.status!=='archived').map(p => ({
      id:p.id,slug:p.slug,title:p.title,subject:p.subject.name,subjectId:p.subject.id,
      steps:p.current ? [{title:p.current.title,code:p.current.code,now:true}] : [],
    })),
    tasks:tasks?.map(t => ({id:t.id,version:t.version,title:t.title,due:t.due.kind==='date' ? t.due.date : t.due.kind==='instant'?dateOf(t.due.at,zone):null})),
    blocks,timer:entry ? {id:entry.id,version:entry.version,status:entry.status==='paused'?'paused':'running',title:entry.intent} : null,
    money:{enabled,locked,hidden,supplies},accounts:money?.accounts.filter(a => !a.archived),
    shops:money?.entries.map(e => e.merchantText).filter(Boolean),categories:money?.categories.map(c => ({id:c.id,label:c.label})),
    bills:money && (bills ?? money.obligations).filter(row => row.status==='scheduled'),supplies:supplies ? money?.supplies.filter(s => !s.archived):undefined,
  }),[home,tasks,blocks,entry,zone,enabled,locked,hidden,supplies,money,bills,lookingBack,lastChangeQuery.data,lastChangeQuery.isFetching]);
  const resume = home?.resume;
  const active = entry && focusClock(entry,Date.now());
  const context = useMemo<PreviewInput>(() => {
    const progress:Record<string,{at:number;total:number;detail?:string}>={};
    for (const p of home?.projects??[]) {
      if (!p.current) continue;
      const step=p.current;
      const same=resume?.projectSlug===p.slug && resume.checkpointCode===step.code;
      progress[p.slug+'/'+step.code]={at:step.step,total:step.stepsTotal,detail:same?resume.objective??undefined:undefined};
    }
    return {page,known,clock:new Date(),zone,source:value.source,progress,historyError:lookingBack&&lastChangeQuery.isError,
      timerSeconds:active?.seconds,clock24h:client.getQueryData<{clock24h?:boolean}>(['settings'])?.clock24h,
      blurred:money?.settings.blurAmounts,ledger:money&&!hidden?{mode:getMode(),entries:money.entries}:undefined};
  },[page,known,zone,value.source,value.text,minute,home,resume,active?.seconds,client,money,hidden,lastChangeQuery.isError,lookingBack]);
  const facts:IdleFacts = {due,minutes:minutes ?? undefined,unfinished:0};
  if (entry && active) facts.timer = {id:'timer',icon:'clock',title:entry.intent||'Focus',
    detail:length(Math.ceil(active.seconds/60))+(active.mode==='remaining'?' left':'')};
  else if (resume?.checkpointTitle && resume.pausedAt && dateOf(resume.pausedAt,zone)===today) facts.step = {
    id:'step',icon:'play',title:resume.checkpointTitle,detail:'Step '+resume.step+' of '+resume.stepsTotal};
  const data = client.getQueryData<LibraryData>(['reader-library',getMode(),authOwner(),authGeneration()]);
  const last = useMemo(() => data && libraryBooks(data).recent[0],[data]);
  if (last?.lastRead && Date.now()-Date.parse(last.lastRead) < 7*86400000) {
    const page = last.currentSection?.pageFrom;
    facts.book = {id:'book',icon:'book',title:last.source.title,detail:last.minutesLeft ? length(last.minutesLeft)+' left' : page?'page '+page:undefined};
  }
  const destinations:Record<string,string|undefined> = {timer:'/focus',review:'/review',book:last && '/read/'+encodeURIComponent(last.source.id),
    step:resume && resume.checkpointCode ? '/p/'+encodeURIComponent(resume.projectSlug)+'/cp/'+encodeURIComponent(resume.checkpointCode) : undefined};
  return {facts,context,options,destinations};
}

function useFind(query:string,options:SearchOptions,first?:Row) {
  const [version,retry] = useState(0);
  const [state,set] = useState<{query:string;options:SearchOptions;hits:Row[];loading?:boolean;failed?:boolean}>();
  useEffect(() => {
    if (!query.trim()) return;
    let hits:Row[] = first?[first]:[], loading=false;
    const timer = setTimeout(() => { loading=true;set({query,options,hits,loading}); },600);
    const cancel = startSearch(query,options,rows => {
      hits=mergeRows(hits,results(rows,options.scope));
      set({query,options,hits,loading});
    },failed => {clearTimeout(timer);set({query,options,hits,failed});});
    return () => {clearTimeout(timer);cancel();};
  },[query,options,version,first]);
  const current = query && state?.query===query && state.options===options ? state : undefined;
  return {hits:current?.hits ?? (first ? [first] : []),failed:current?.failed,loading:current?.loading,retry:() => retry(n => n+1)};
}

function readPath(reading:Reading,options:SearchOptions):Row|undefined {
  const part = reading.parts[0];
  if (reading.parts.length!==1 || part?.action!=='open' || part.asks.length || part.choices.length || part.values.command || !part.values.to) return;
  const {title,path,to} = part.values;
  const current = options.onDevicePaths?.find(row => row.id===path?.id) as import('../../../data/types').ProjectSummary | undefined;
  const point = path?.step && current?.current;
  const detail = point ? path!.title+', step '+point.step+' of '+point.stepsTotal : current?.subject.name ?? '';
  return {id:'opening',title:title!,detail,step:point ? {at:point.step,total:point.stepsTotal} : undefined,
    icon:'layers',button:'Open',search:{id:'opening:'+to,title:title!,group:'Lemma',score:1,action:{type:'navigate',to}}};
}

async function openPage(url:string) {
  const parsed = new URL(url);
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return;
  if (!browserAvailable() || await openBrowser(parsed.href)==='unsupported') window.open(parsed.href,'_blank','noopener,noreferrer');
}

export function LineBar(input:LineInput) {
  // File review belongs to the same selection until Back.
  const owner=recentSession();
  const origin=useRef(input.page);
  if(input.page!=='/?view=files')origin.current=input.page;
  return <PageBar key={owner+'|'+origin.current+'|'+(input.frame.tone==='private')} {...input}/>;
}

function PageBar(input:LineInput) {
  const {frame,page,value,update} = input;
  const locked = useMoneyLocked();
  const withFiles=fileBarEnabled()&&frame.tone!=='private'&&page!=='/?view=files';
  const intake=useIntake(withFiles);
  const {draft,state}=intake;
  const shown=useRef('');
  useLayoutEffect(()=>{
    if(page.split('?')[0]!=='/more/notebook'||frame.tone==='private')return;
    const session=recentSession();
    return registerNotesReading(text=>{
      if(session===recentSession())update({...blank,text,source:'pasted',open:true,touched:true});
    },text=>value.open&&value.text===text&&value.source==='shared');
  },[page,frame.tone,update,value.open,value.text,value.source]);
  useEffect(()=>{
    if (!withFiles||!draft.current()) return;
    const selection=state.items.map(item=>item.ref).join(',');
    if (selection && (selection!==shown.current||state.incoming)) update(v=>({...v,open:true,pulled:true}));
    shown.current=selection;
  },[state,withFiles,draft,update]);
  useEffect(()=>{
    if (!withFiles||!value.open) return;
    const paste=(event:ClipboardEvent)=>{
      if (event.defaultPrevented||!event.clipboardData?.files.length||!(event.target instanceof Element)||
          !event.target.closest('.ln-writing .ln-bar textarea')) return;
      event.preventDefault();
      draft.add(webInputs([...event.clipboardData.files],'paste'));
    };
    document.addEventListener('paste',paste);
    return ()=>document.removeEventListener('paste',paste);
  },[draft,withFiles,value.open]);
  const money = value.scope==='money' || !!readAmount(value.text) || moneyQuestion(value.text) || looksLikeMoneyQuery(value.text) || /\b(?:cash|upi|paid|got|owes?)\b|\b(?:has|mein|ko|se)\s+(?:₹\s*|rs\.?\s*|inr\s*)?\d/i.test(value.text);
  const left=useLeft(input,intake,withFiles,locked,money);
  const {clear}=left;
  if (withFiles && draft.current()&&state.items.length>0 && value.open)
    return <FileWriting {...input} draft={draft} clear={clear}/>;
  if (!value.open && !value.text) return <Bar {...frame} onOpen={() => update(v => ({...v,open:true}))}/>;
  return <Writing {...input} clear={clear} left={left}/>;
}

function FileWriting(input:LineInput&{draft:Intake;clear:()=>void}) {
  const {draft,clear,value,frame,page}=input;
  const work=useFileWork({draft,clear,origin:page});
  const picker=useRef<HTMLInputElement>(null),camera=useRef<HTMLInputElement>(null);
  const pick=()=>{
    if (!nativePick()) {picker.current?.click();return;}
    const owner=recentSession();
    void addPicked(owner,undefined,draft).catch(()=>{
      if (owner===recentSession()) done({title:'Pick again',fault:true});
    });
  };
  const choice=intendedUse(value.text,work.allChoices);
  const add=(element:HTMLInputElement)=>{
    const files=[...element.files??[]];element.value='';
    if (files.length) addLocal(draft,files);
  };
  const end=<><input hidden type="file" multiple ref={picker} onChange={event=>add(event.currentTarget)}/>
    <input hidden type="file" accept="image/*" capture="environment" ref={camera} onChange={event=>add(event.currentTarget)}/>
    <button type="button" className="ln-bar-clip" data-part="bar-clip" disabled={work.busy} onClick={pick} aria-label="Add another">
      <Icon name="plus" size={24}/></button></>;
  const {items,incoming}=draft.get();
  const show=<>
    {incoming&&<div className="ln-write-scroll"><button type="button" onClick={()=>draft.acceptIncoming(false)}>Add to these files</button>
      <button type="button" onClick={()=>draft.acceptIncoming(true)}>Replace these files</button></div>}
    {work.paths?<div className="ln-write-scroll"><h2>Choose a subject</h2>{work.paths.map(path=>
      <button type="button" className="ln-write-row" key={path.slug} onClick={path.pick}>{path.title}</button>)}</div>:
      <Files draft={draft} choices={work.select?[]:work.choices} items={work.items} busy={work.busy} select={work.select}
        message={work.message} reasons={work.rows.length?()=>work.openProblems():undefined}
        remove={ref=>{
          draft.remove(ref);
          if (!draft.get().items.length) {
            if (value.text) input.update(v=>({...v,pulled:false}));
            else clear();
          }
        }}
        use={id=>id==='camera'?camera.current?.click():void work.choose(id,value.text)}/>}
  </>;
  const voice=useNativeVoice();
  const owner=recentSession();
  const say:BarProps['onSay']=voice.available?insert=>{
    void voice.listen().then(words=>{
      if (!words||owner!==recentSession()||!draft.current()) return;
      insert(words);
      input.update(v=>({...v,source:'said'}));
    },()=>{});
  }:undefined;
  return <BarSurface {...input} ask={()=>input.update(v=>({...v,pulled:false}))} frame={{...frame,end,placeholder:items.length===1?'Say what to do with it':'Say what to do with them'}}
    label="Files" panel={show} say={say} button={choice==='capture'?'Keep it':'Open'} disabled={work.busy||!!work.select||!!work.paths||incoming}
    submit={()=>choice==='camera'?camera.current?.click():void work.choose(choice,value.text)}/>;
}

function Writing(input:LineInput & {clear:()=>void;left:ReturnType<typeof useLeft>}) {
  const {value,update,frame,clear,left} = input;
  const navigate = useNavigate();
  const voice = useNativeVoice();
  const [area,filter] = useState<Area>(value.scope ?? 'all');
  const request = areaOf(value.text,area);
  const {facts,context,options,destinations} = useFacts(input,request.scope);
  const session = options.session;
  const canGo=frame.tone!=='private'&&!frame.asking&&!frame.assistant;
  const writePath=(text:string)=>update(v=>({...v,text,scope:undefined,source:'shared',touched:true,pulled:false,open:true}));
  const ways=useWays(value.text,value.open&&canGo,writePath,clear);
  const inWays=!!ways;
  const reading=useMemo<Reading>(()=>inWays?
    {kind:'unread',line:value.text,parts:[],offers:[],rest:value.text,source:value.source}:
    readForBar(value.text,context),[context,value.text,value.source,inWays]);
  const lead = reading.parts[0];
  const path = useMemo(() => readPath(reading,options),[reading,options]);
  const write = (text:string) => update(v => ({...v,text,source:'shared',touched:true,pulled:false,open:true}));
  const query = lead?.action==='searchLemma' || lead?.action==='searchWeb' ? lead.values.query ?? '' : request.query;
  const intent = useMemo(() => resolveSearchIntent(query,options),[query,options]);
  const protectedTerms = useRef(new Set<string>());
  const key = query.trim().toLocaleLowerCase();
  const ledger = reading.parts.some(part => actions[part.action].area==='money'||part.action==='undoLast'&&part.values.change?.money);
  const privateMoney = intent.privateMoney || ledger || accountWords(query) || moneyQuestion(query) || !!readAmount(query) || protectedTerms.current.has(key);
  useLayoutEffect(() => {
    if (ledger || intent.privateMoney && resolveSearchIntent(query,{...options,scope:'all'}).privateMoney) {
      protectedTerms.current.add(key);
    }
  },[ledger,intent.privateMoney,key,query,options]);
  const searchOptions = useMemo(() => privateMoney ? {...options,privateMoneyHint:true} : options,[options,privateMoney]);
  const sensitive = looksLikeBrowserSearchSecret(query);
  const inNotes=/^\s*find in notes:\s*([\s\S]*)$/i.exec(value.text)?.[1].trim();
  const eligible = !inWays && inNotes===undefined && value.open && !sensitive && !value.text.startsWith('/') && (reading.kind==='find'||!!path && !privateMoney);
  const found = useFind(eligible ? query : '',searchOptions,privateMoney ? undefined : path);
  const model:FoundModel = {query,scope:request.scope,hits:found.hits,failed:found.failed,loading:found.loading,
    privateMoney:!!privateMoney || sensitive || options.deferExternal,web:!privateMoney && ['all','web'].includes(request.scope),
    assistant:frame.connected==='claude'?'Claude':frame.connected==='chatgpt'?'ChatGPT':undefined};
  const remember=(text:string,kind:'web'|'answer')=>rememberBarLine(text,kind,
    {session,private:frame.tone==='private',money:!!model.privateMoney});
  const answer = !privateMoney && !sensitive ? reading.answer : undefined;
  const [selected,select] = useState<string>();
  const {rows,best} = choices(model,value.pulled);
  const items = [...rows,...(model.hits.length ? [model.hits[0]]:[])].filter(row => row.button);
  const chosen = items.find(row => row.id===selected) ?? best;
  const [busy,setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current=true; return () => {alive.current=false;}; },[]);
  useEffect(() => {select(undefined);},[value.text,area]);
  const idle = !value.text.trim();
  const waiting=useWaitingPanel({context,left,privatePage:frame.tone==='private',assistant:model.assistant,
    idle,opened:value.open,pull:()=>update(v=>({...v,pulled:true}))});
  const ask=(words:string)=>{
    if(waiting.online||!words)input.ask(words);
    else if(!model.privateMoney)left.hold(frame.connected==='claude'?'Claude':frame.connected==='chatgpt'?'ChatGPT':undefined);
  };
  facts.unfinished=waiting.count;
  if (value.pulled && !value.text.trim()) facts.pins=pinnedAnswers(session).map(row=>row.query);
  const label = waiting.unfinished?'Not finished yet':waiting.panel?'Waiting to go out':idle ? carryOn(facts,value.pulled).length ? 'Carry on' : 'Lines that work here' :
    answer ? answer.title : rows[0]?.title ?? best?.title ?? 'Search';
  const updateArea = (scope:Area) => {
    if (request.query!==value.text) update(v => ({...v,text:request.query,scope:undefined,touched:true}));
    filter(scope);
  };
  const pick = async (row:Row) => {
    if (pending.current || session!==recentSession()) return;
    if (row.id.startsWith('answer:')) {write(row.title);return;}
    if (row.id==='provider') { found.retry(); return; }
    if (row.id==='left') { waiting.openList();return; }
    if (row.id==='ask') { if (!model.privateMoney) ask(query);return; }
    if (row.id==='note') {write('note '+query);return;}
    if (destinations[row.id]) { clear();void navigate(destinations[row.id]!);return; }
    pending.current=true;
    setBusy(true);
    try {
      const action = row.search?.action;
      if (!waiting.online&&(row.id==='web'||action?.type==='browser')) return;
      if (row.id==='web' && model.web && !model.privateMoney) {
        await openPage(webSearchUrl(query));
        void remember(query,'web');
      }
      else if (action?.type==='navigate') {
        if (row.search && !model.privateMoney && frame.tone!=='private') rememberSearchRow(row.search,session);
        void navigate(action.to,{state:action.state});
      } else if (action?.type==='browser' && !model.privateMoney) await openPage(action.url);
      else if (action?.type==='copy') await navigator.clipboard.writeText(action.text);
      else return;
      if (alive.current && session===recentSession()) clear();
    } catch {
      if (alive.current) done({title:'Couldn’t open this.',fault:true});
    } finally {
      pending.current=false;
      if (alive.current) setBusy(false);
    }
  };
  const action = lead && actions[lead.action];
  const direct = !eligible && !sensitive && !privateMoney && reading.parts.length===1 && !!lead && lead.action!=='sum' &&
    action?.class==='runs' && action.undo!=='tested' && !lead.asks.length && !lead.choices.length;
  const needsNet=!waiting.online&&(chosen?.id==='web'||chosen?.search?.action.type==='browser'||direct&&lead?.action==='searchWeb');
  const button = needsNet?'This needs a connection.':answer?'Copy':direct ? action!.button(lead!.values as never):reading.parts.length===2?'Do both':chosen?.button ?? 'Search';
  const submit = async () => {
    if (pending.current || session!==recentSession()) return;
    if (!answer && !direct) { if (chosen && eligible) await pick(chosen);return; }
    pending.current=true;
    setBusy(true);
    try {
      if (answer) {
        const result = copyNumber(answer);
        await navigator.clipboard.writeText(result);
        if (alive.current) done({title:result+' copied'});
        void remember(value.text,'answer');
      } else if (direct && lead) {
        await run(lead,{getLocation:()=>input.page,zone:context.zone,navigate,openAddress:openPage,current:()=>recentSession()===session});
      }
      if (alive.current && session===recentSession()) clear();
    } catch {
      if (alive.current) done({title:answer?'Couldn’t copy this.':'Couldn’t open this.',fault:true});
    } finally { pending.current=false;if (alive.current) setBusy(false); }
  };
  const pageReading = usePageReading({reading,context,session,clear,
    visible:value.open && !inWays && !sensitive && !privateMoney});
  const localAnswer=useAnswer({input:{...input,ask},session,lead,context,clear,alternative:pageReading.alternative,
    visible:value.open && !sensitive && !pageReading.bar && reading.parts.length===1 && !reading.rest.trim()});
  const primary = inNotes===undefined && !eligible && !!lead && !answer && !sensitive && (!privateMoney || ledger)
    && (action?.class!=='runs' || action.undo==='tested' || lead.choices.length>0 || reading.parts.length>1);
  const readingUI=useActionReading({input:{...input,ask},session,reading,context,money:ledger,clear,openPage,
    enabled:value.open && primary && !pageReading.bar,alternative:pageReading.alternative});
  const panel = waiting.panel ?? (idle ? <Idle facts={facts} pulled={value.pulled} suggestions={examples(context)} pick={pick} write={write} go={canGo?()=>writePath('/'):undefined}
      all={() => {clear(); void navigate('/?view=understands');}}/> :
    answer ? <Sum query={value.text} answer={answer} write={write}/> :
      <Found model={model} pulled={value.pulled} pick={pick} selected={selected} filter={updateArea}/>);
  const speech=useRef(false);
  const currentLine=useRef('');
  useLayoutEffect(()=>{
    currentLine.current=JSON.stringify([input.page,value.text]);
    return ()=>{currentLine.current='';};
  },[input.page,value.text]);
  const say:BarProps['onSay'] = voice.available && frame.tone!=='private' ? insert => {
    if (speech.current) return;
    const line=currentLine.current;
    speech.current=true;
    void voice.listen().then(words => {
      if (!words?.trim() || !alive.current || line!==currentLine.current || session!==recentSession()) return;
      insert(words);
      update(v => ({...v,source:'said'}));
    },() => {}).finally(()=>{speech.current=false;});
  } : undefined;
  if(ways)return <BarSurface {...input} label="Places" ask={()=>{}} say={say}
    button={ways.canOpen?'Open':''} disabled={ways.busy||!ways.canOpen}
    allowEnter={value.source!=='said'&&value.source!=='pasted'&&ways.canOpen}
    nextPlace={ways.nextPlace} move={ways.move} submit={ways.submit}
    panel={<Ways view={ways.view} pick={ways.pick} write={writePath} active={ways.active} ready={ways.ready}/>}/>;
  if(inNotes!==undefined){
    const allowed=!!inNotes&&!sensitive&&!privateMoney&&frame.tone!=='private';
    const searchNotes=()=>{
      if(!allowed||session!==recentSession())return;
      clear();
      void navigate('/more/notebook?q='+encodeURIComponent(inNotes));
    };
    return <BarSurface {...input} ask={()=>{}} say={say} label="Search notes" button="Find"
      allowEnter={value.source==='typed'} disabled={!allowed} submit={searchNotes}
      panel={<div className="ln-write-scroll"><ReadingRow title="Search notes" sub={inNotes}/></div>}/>;
  }
  if (pageReading.bar) return <BarSurface {...input} {...pageReading.bar} say={say}/>;
  if (localAnswer?.dialog) return localAnswer.dialog;
  if (localAnswer?.bar) return <BarSurface {...input} {...localAnswer.bar} say={say}/>;
  if (readingUI?.dialog) return readingUI.dialog;
  if (readingUI?.bar) return <BarSurface {...input} {...readingUI.bar} say={say}/>;
  const alternative = pageReading.alternative;
  const first = alternative && !eligible && !answer && lead ? describePart(lead,context) : undefined;
  const optionsPanel = first ? <div className="ln-write-scroll">
    <ReadingRow title={first.title} sub={first.detail}/>{alternative}
  </div> : alternative ? <>{panel}{alternative}</> : panel;
  return <BarSurface {...input} frame={waiting.unfinished?{...frame,placeholder:'Or start a new line'}:frame} ask={words => ask(model.privateMoney?'':words)} label={label} button={button} panel={optionsPanel} submit={submit} say={say}
    allowEnter={value.source==='typed' && (!!answer || !!chosen && eligible || direct && mayEnter(reading))}
    disabled={needsNet || busy || !answer && !direct && !(chosen && eligible)}
    move={direction => {
      const index = items.findIndex(row => row.id===chosen?.id);
      if (items.length) select(items[(index+direction+items.length)%items.length].id);
    }}/>;
}

export interface BarSurfaceProps extends LineInput {
  label:string;
  panel:ReactNode;
  button:string;
  disabled?:boolean;
  allowEnter?:boolean;
  selection?:{start:number;end:number};
  say?:BarProps['onSay'];
  move?:(direction:number)=>void;
  nextPlace?:()=>void;
  submit:()=>void;
}
// Adjacent amounts and names can be closer than one fingertip. Keep the
// larger padded targets, and give the letter nearest the tap the first say.
function nearestWord(event:MouseEvent<HTMLDivElement>) {
  if (!event.detail || !(event.target instanceof HTMLElement) || !event.target.matches('mark[role=button]')) return;
  let nearest=event.target, distance=Infinity;
  const range=document.createRange();
  for (const mark of event.currentTarget.querySelectorAll<HTMLElement>('mark[role=button]')) {
    range.selectNodeContents(mark);
    for (const box of range.getClientRects()) {
      const next=Math.hypot(Math.max(0,box.left-event.clientX,event.clientX-box.right),
        Math.max(0,box.top-event.clientY,event.clientY-box.bottom));
      if (next<distance) { distance=next; nearest=mark; }
    }
  }
  if (nearest!==event.target) { event.stopPropagation(); nearest.click(); }
}
export function BarSurface({page,value,frame,update,ask,label,panel,button,disabled,allowEnter,submit,move,nextPlace,say,selection}:BarSurfaceProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  const voice=useSay(field,page,value.text,say);
  const next = useRef<LineSource>('typed');
  const pull = useCallback((pulled:boolean) => update(v => ({...v,pulled})),[update]);
  const close = useCallback(() => update(v => ({...v,pulled:false,open:false})),[update]);
  useLayoutEffect(() => {
    if (value.open && !value.pulled) field.current?.focus();
    else field.current?.blur();
  },[value.open,value.pulled]);
  useLayoutEffect(()=>{
    if (!selection || !field.current) return;
    field.current.focus();
    field.current.setSelectionRange(selection.start,selection.end);
  },[selection]);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    const bar = field.current?.closest<HTMLElement>('.ln-bar');
    if (bar && wasOpen.current && !value.open) bar.style.animation = partMotion('bar.close','ln-writing-back');
    wasOpen.current = value.open;
  },[value.open]);
  const [atEnd,setAtEnd] = useState(true);
  const bar = <div className="ln-write-input" data-no-action={!button||undefined} data-caret={atEnd || undefined} onClickCapture={nearestWord}
    onSelectCapture={() => {
      const node = field.current;
      setAtEnd(!!node && node.selectionStart===node.value.length && node.selectionEnd===node.value.length);
    }}
    onPasteCapture={() => {next.current='pasted';}}
    onDropCapture={() => {next.current='shared';}}
    onFocusCapture={event => {
      if (event.target instanceof HTMLTextAreaElement && (!value.open || value.pulled)) update(v => ({...v,open:true,pulled:false}));
    }}
    onBlurCapture={event => {
      if (event.target instanceof HTMLTextAreaElement && !event.relatedTarget && !value.text && !value.pulled) {
        requestAnimationFrame(() => {
          if (field.current && document.activeElement===document.body) update(v => v.pulled||v.text ? v : {...v,open:false});
        });
      }
    }}
    onKeyDownCapture={event => {
      if (event.target!==field.current || event.nativeEvent.isComposing || event.shiftKey) return;
      if (event.key==='ArrowRight'&&nextPlace&&field.current?.selectionStart===value.text.length) {
        event.preventDefault();nextPlace();return;
      }
      if (event.key==='ArrowUp' || event.key==='ArrowDown') {
        event.preventDefault();
        move?.(event.key==='ArrowUp'?-1:1);
      }
      if (event.key!=='Enter') return;
      event.preventDefault();
      event.stopPropagation();
      if (!button)return;
      if (allowEnter && !disabled) submit();
      else {
        void import('../../../ui/v7/haptics').then(({haptic}) => haptic('warning'));
        event.currentTarget.querySelector<HTMLButtonElement>('.ln-bar-action')?.focus();
      }
    }}>
    <Bar {...frame} inputRef={field} text={value.text} keepOpen={value.open && !value.pulled}
      panelHint placeholder={value.text && (!value.open || value.pulled) ? value.text : frame.placeholder}
      card={value.open ? undefined : frame.card} onSay={voice.say}
      onMark={() => ask(value.text)} onHold={frame.onHold && (() => ask(value.text))}
      onText={text => {
        const source = next.current;
        next.current='typed';
        update(v => ({...v,text,source,open:true,touched:true,pulled:false}));
      }} action={{label:button,state:disabled?'off':'ready'}} onSubmit={submit}/>
  </div>;
  if (!value.open) return bar;
  return <Panel label={label} pulled={value.pulled} close={voice.overlay?voice.close:close} pull={pull} field={bar} overlay={voice.overlay}>{panel}</Panel>;
}
