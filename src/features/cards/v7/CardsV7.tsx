import {RadioGroup} from '../../../ui/v7/RadioGroup';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router';
import {infiniteQueryOptions,useInfiniteQuery,type QueryClient} from '@tanstack/react-query';
import {Pause} from 'lucide-react';
import {getApi} from '../../../data';
import {useCreateNote,useHome,useProject,useProjects,useSettings} from '../../../data/hooks';
import type {CardRow,ProjectSummary} from '../../../data/types';
import {v12On} from '../../../ui/v12/flag';
import {StudySectionHeader} from '../../../app/v7/StudyTabs';
import {BarSlot} from '../../../ui/v12/BarSlot';
import {HubHeader} from '../../../app/v7/PageHeaders';
import {isFlagOn} from '../../../flags';
import {Button,Sheet,Skeleton} from '../../../ui/v7/components';
import {SubjectMark,subjectClass} from '../../../ui/v7/Subject';
import {MathText} from '../../../ui/MathText';
import {ownerZone} from '../../../lib/format';
import {useToast} from '../../../ui/Toast';
import {kitSubject} from '../../atlas/v7/model';
import {PathsTabs} from '../../projects/v7/PathsV7';
import {useNewCardEditor} from '../useNewCardEditor';
import type {EditorValue} from '../Editor';
import {CardEditorSheet} from './CardEditorSheet';
import FirstCardPanel from './FirstCardPanel';
import {studyStatus,queryWaiting,queryFailed} from './studyStatus';
import {cardFilters,cardMeta,isDueToday,sortCards,stateWords,type CardSort,type CardStateFilter} from './cardsModel';
import './cards.css';

const cardPage=(filters:ReturnType<typeof cardFilters>)=>infiniteQueryOptions({
 queryKey:['v7-cards',filters],initialPageParam:0,staleTime:30_000,
 queryFn:({pageParam})=>getApi().searchCardsPage({...filters,offset:pageParam}),
 getNextPageParam:last=>last.nextOffset??undefined,
});

export function warmCards(cache:QueryClient){
 return cache.prefetchInfiniteQuery(cardPage(cardFilters({query:'',slug:'',checkpoint:'',state:'all',comments:false})));
}

function Choice({title,open,onClose,options,value,onChange}:{title:string;open:boolean;onClose:()=>void;options:{value:string;label:string}[];value:string;onChange:(value:string)=>void}){
 const [draft,setDraft]=useState<string>();
 const close=()=>{setDraft(undefined);onClose();};
 const commit=(next:string)=>{onChange(next);close();};
 return <Sheet open={open} onClose={close} title={title} footer={<Button variant="primary" onClick={()=>draft===undefined?close():commit(draft)}>Done</Button>}>
  <RadioGroup label={title} className="v7-cards-choices" value={draft??value} onChange={setDraft} onActivate={commit}
   options={options.map(option=>({value:option.value,className:'v7-filter-chip',children:option.label}))}/>
 </Sheet>;
}
function CheckpointChoice({slug,value,onChange,open,onClose}:{slug:string;value:string;onChange:(code:string)=>void;open:boolean;onClose:()=>void}){
 const project=useProject(slug);
 return <Choice title="Checkpoint" open={open} onClose={onClose} value={value} onChange={onChange}
  options={[{value:'',label:'All checkpoints'},...(project.data?.checkpoints??[]).filter(cp=>cp.ui!=='proposed').map(cp=>({value:cp.code,label:cp.title}))]}/>;
}
function Row({row,project,now,zone,selected}:{row:CardRow;project:ProjectSummary|undefined;now:Date;zone:string;selected?:number}){
 const subject=kitSubject(project?.subject.name??''),due=row.status!=='suspended'&&isDueToday(row,now,zone);
 return <li className={'v7-cards-row '+subjectClass(subject)}>
  <Link to={'/cards/'+row.noteNo} aria-current={selected===row.noteNo?'page':undefined}>
   <span className="v7-cards-glyph" aria-hidden="true"><SubjectMark subject={subject}/></span>
   <span className="v7-cards-text"><span className="v7-cards-front"><MathText source={row.front}/></span>
    <small>{cardMeta(row,now,zone,project?.title)}</small></span>
   {row.status==='suspended'?<Pause className="v7-cards-paused" aria-label="Paused"/>:due?<span className="v7-cards-due" role="img" aria-label="Due today"/>:<span/>}
  </Link>
 </li>;
}

/** PLAN §6.11 Cards (Paths › Cards): search, filter chips that open pickers, a sort, a count line, 72 px rows that load further
 *  pages as you scroll (with "Load more" as the keyboard path). Capture opens the editor for a new card. */
/**
 * R0 · F05: a card total is exact, never "50+". With no filter (or only a path) the total comes from the paths' card
 * counts, the same number the path's Cards tab shows; otherwise it is the rows loaded so far, said plainly.
 */
export function cardCountLabel({shown,more,exact}:{shown:number;more:boolean;exact:number|null}):string{
 const n=(value:number)=>value.toLocaleString('en-GB').replace(/,/g,'\u2009');
 const total=exact!==null&&exact>=shown&&(more||exact===shown)?exact:more?null:shown;
 if(total!==null)return n(total)+(total===1?' card':' cards');
 return n(shown)+' cards shown · more as you scroll';
}
export default function CardsV7({embedded=false,selected,onFirst}:{embedded?:boolean;selected?:number;onFirst?:(noteNo:number|null)=>void}={}){
 const [params]=useSearchParams(),notify=useToast();
 const editor=useNewCardEditor();
 const projects=useProjects(),home=useHome(),settings=useSettings(),create=useCreateNote();
 const zone=ownerZone(settings.data),now=useMemo(()=>new Date(),[]);
 const [search,setSearch]=useState(params.get('q')??''),[query,setQuery]=useState(search);
 const [slug,setSlug]=useState(params.get('path')??''),[checkpoint,setCheckpoint]=useState('');
 const [state,setState]=useState<CardStateFilter>('all'),[comments,setComments]=useState(false),[sort,setSort]=useState<CardSort>('due');
 const [filtersOpen,setFiltersOpen]=useState(false);
 const [sheet,setSheet]=useState<'path'|'state'|'checkpoint'|'sort'|null>(null);
 const sentinel=useRef<HTMLDivElement>(null);
 useEffect(()=>{const timer=setTimeout(()=>setQuery(search),250);return()=>clearTimeout(timer);},[search]);
 useEffect(()=>{window.addEventListener('v7:new-card',editor.open);return()=>window.removeEventListener('v7:new-card',editor.open);},[editor.open]);
 const filters=cardFilters({query,slug,checkpoint,state,comments});
 const cards=useInfiniteQuery(cardPage(filters));
 const loaded=useMemo(()=>cards.data?.pages.flatMap(page=>page.rows)??[],[cards.data]);
 const rows=useMemo(()=>sortCards(state==='due'?loaded.filter(row=>row.status!=='suspended'&&isDueToday(row,now,zone)):loaded,sort),[loaded,state,sort,now,zone]);
 const active=!!(slug||checkpoint||state!=='all'||comments||search);
 const needsPaths=!active&&rows.length===0&&!cards.hasNextPage;
 const status=studyStatus({pending:queryWaiting(cards)||state==='due'&&queryWaiting(settings)||needsPaths&&queryWaiting(projects),
  failed:queryFailed(cards)||state==='due'&&queryFailed(settings)||needsPaths&&queryFailed(projects),empty:rows.length===0&&!cards.hasNextPage});
 useEffect(()=>{if(status==='ready'||status==='empty')onFirst?.(rows[0]?.noteNo??null);},[status,rows,onFirst]);
 const bySlug=useMemo(()=>new Map((projects.data??[]).map(row=>[row.slug,row])),[projects.data]);
 const paths=(projects.data??[]).filter(row=>!row.system);
 useEffect(()=>{
  const node=sentinel.current;if(!node||typeof IntersectionObserver==='undefined')return;
  const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)&&cards.hasNextPage&&!cards.isFetchingNextPage)void cards.fetchNextPage();},{rootMargin:'320px'});
  observer.observe(node);return()=>observer.disconnect();
 },[cards]);
 async function save(value:EditorValue){
  try{
   const result=await create.mutateAsync({front:value.front,back:value.back,type:value.type,kind:value.kind,projectSlug:value.projectSlug,checkpointCode:value.checkpointCode,operationId:value.operationId});
   notify('Card created',{tone:'success'});editor.showCreated(result.noteNo);
  }catch{notify('Could not create the card.',{tone:'danger'});}
 }
 const pathTitle=slug?bySlug.get(slug)?.title??slug:'';
 const filterCount=[slug,checkpoint,state!=='all',comments].filter(Boolean).length;
 const due=home.data?.due??0;
 const Tag=embedded?'section':'main';
 return <Tag id={embedded?undefined:'main-content'} className="v7-page v7-cards" aria-label="Cards" data-study-status={status}>
  {v12On()?<StudySectionHeader title="Cards"><div className="study-hub-search"><input type="search" className="v7-field v7-cards-search" aria-label="Search cards" placeholder="Search cards" value={search} onChange={event=>setSearch(event.target.value)}/><BarSlot icon="filter" label={'Filter'+(filterCount?' · '+filterCount:'')} aria-haspopup="dialog" onClick={()=>setFiltersOpen(true)}/></div></StudySectionHeader>:<HubHeader title="Cards"><PathsTabs current="cards"/>
   <input type="search" className="v7-field v7-cards-search" aria-label="Search cards"
    placeholder="Search cards" value={search} onChange={event=>setSearch(event.target.value)}/>
  </HubHeader>}
  <Sheet open={filtersOpen} title="Card filters" onClose={()=>setFiltersOpen(false)}>
  <div className="v7-cards-filters" role="group" aria-label="Card filters">
   <button type="button" className="v7-filter-chip" aria-pressed={!!slug} aria-haspopup="dialog" onClick={()=>setSheet('path')}>{pathTitle||'Path'}</button>
   <button type="button" className="v7-filter-chip" aria-pressed={state!=='all'} aria-haspopup="dialog" onClick={()=>setSheet('state')}>{state==='all'?'State':stateWords[state]}</button>
   {slug&&<button type="button" className="v7-filter-chip" aria-pressed={!!checkpoint} aria-haspopup="dialog" onClick={()=>setSheet('checkpoint')}>{checkpoint||'Checkpoint'}</button>}
   <button type="button" className="v7-filter-chip" aria-pressed={comments} onClick={()=>setComments(value=>!value)}>Has comments</button>
   <button type="button" className="v7-filter-chip v7-cards-sort" aria-haspopup="dialog" onClick={()=>setSheet('sort')}>{sort==='due'?'Due first':'Newest'}</button>
  </div>
  </Sheet>
  {(status==='ready'||status==='empty'&&active)&&<div className="v7-cards-count">
   <span aria-live="polite">{cardCountLabel({shown:rows.length,more:!!cards.hasNextPage,exact:slug&&!checkpoint&&state==='all'&&!comments&&!search?bySlug.get(slug)?.cardsCount??null:!active?(projects.data??[]).reduce((sum,row)=>sum+row.cardsCount,0):null})}{due>0&&!active?' · '+due.toLocaleString('en-GB')+' due':''}</span>
   {!v12On()&&<Button small aria-haspopup="dialog" onClick={()=>setFiltersOpen(true)}>Filter{filterCount?' · '+filterCount:''}</Button>}
  </div>}
  {status==='loading'&&<div className="v7-cards-pending" role="status" aria-label="Loading cards"><Skeleton/><Skeleton/></div>}
  {status==='error'&&<div role="alert" className="v7-cards-empty"><p>Erratum: cards didn’t load. Try again.</p><Button onClick={()=>{void cards.refetch();if(state==='due')void settings.refetch();if(needsPaths)void projects.refetch();}}>Try again</Button></div>}
  {status==='ready'&&<ul className="v7-cards-list" aria-label="Cards">{rows.map(row=><Row key={row.noteNo} row={row} project={bySlug.get(row.projectSlug)} now={now} zone={zone} selected={selected}/>)}</ul>}
  {status==='empty'&&active&&<EmptyMoment art="cards" title="∅ No cards match these filters" action={{label:'Clear filters',onClick:()=>{setSlug('');setCheckpoint('');setState('all');setComments(false);setSearch('');}}}/>}
  {/* Keep a recoverable first-card draft accessible even if the write filled the library. */}
  {!active&&(status==='empty'||status==='ready')&&<FirstCardPanel libraryEmpty={status==='empty'} hasPaths={paths.some(path=>path.status!=='archived')}
   fallback={status==='empty'?<EmptyMoment title="No cards yet">Your tutor proposes cards after each session, or use Capture to write one.</EmptyMoment>:null}/>}
  {status==='ready'&&cards.isFetchingNextPage&&<Skeleton/>}
  <div ref={sentinel} aria-hidden="true"/>
  {status==='ready'&&cards.hasNextPage&&<Button className="v7-cards-more" loading={cards.isFetchingNextPage} onClick={()=>{void cards.fetchNextPage();}}>Load more</Button>}
  <Choice title="Path" open={sheet==='path'} onClose={()=>setSheet(null)} value={slug} onChange={value=>{setSlug(value);setCheckpoint('');}}
   options={[{value:'',label:'All paths'},...paths.map(row=>({value:row.slug,label:row.title}))]}/>
  <Choice title="State" open={sheet==='state'} onClose={()=>setSheet(null)} value={state} onChange={value=>setState(value as CardStateFilter)}
   options={(Object.keys(stateWords) as CardStateFilter[]).map(value=>({value,label:stateWords[value]}))}/>
  {slug&&<CheckpointChoice slug={slug} value={checkpoint} onChange={setCheckpoint} open={sheet==='checkpoint'} onClose={()=>setSheet(null)}/>}
  <Choice title="Sort" open={sheet==='sort'} onClose={()=>setSheet(null)} value={sort} onChange={value=>setSort(value as CardSort)}
   options={[{value:'due',label:'Due first'},{value:'newest',label:'Newest'}]}/>
  {editor.visible&&<CardEditorSheet key={editor.key} draft={editor.draft} open onClose={editor.close} busy={create.isPending} onSubmit={value=>{void save(value);}}/>}
 </Tag>;
}
