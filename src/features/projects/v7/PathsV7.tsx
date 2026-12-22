import {v12On} from '../../../ui/v12/flag';
import {BarSlot} from '../../../ui/v12/AppBar';
import {Sheet} from '../../../ui/v7/Sheet';
import {StudySectionHeader,StudyTabs} from '../../../app/v7/StudyTabs';
import {useOsNavigation} from '../../../app/v7/osNavPreference';
import {RadioGroup} from '../../../ui/v7/RadioGroup';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {reviewHref} from '../../../data/review-target';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {useEffect,useMemo,useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {Link,useLocation,useNavigate} from 'react-router';
import {Archive,Pause,Pin,PinOff,Play,Plus,RotateCcw,CircleCheck,Trash2} from 'lucide-react';
import {useArchivedProjects,useDeckTree,useProjects,useRestoreDeletedProject,useUpdateProject} from '../../../data/hooks';
import {getApi} from '../../../data';
import {authOwner} from '../../../data/authBoundary';
import {sweepDeletedPaths} from './deletedPathsSweep';
import type {ProjectStatus,ProjectSummary} from '../../../data/types';
import {HubHeader} from '../../../app/v7/PageHeaders';
import {useReadingIntent} from '../../../app/v7/readingIntent';
import {useBaseSurfaceMotion} from '../../../app/surfaceBeta';
import {useSignatureElement,useSignatureNavigation} from '../../../app/v7/signatureTransition';
import {createLazyModule} from '../../../app/lazyModule';
import {isFlagOn} from '../../../flags';
import LazyOverlay from '../../../app/v7/LazyOverlay';
import {Button} from '../../../ui/v7/Controls';
import {Skeleton} from '../../../ui/v7/SurfaceContent';
import {useOnline} from '../../../ui/v7/savedCopy';
import {RowMenu} from '../../../ui/v7/RowMenu';
import {StatusBadge} from '../../../ui/v7/Status';
import {Emblem} from '../../../ui/v7/Emblem';
import {SubjectMark,subjectClass} from '../../../ui/v7/Subject';
import {useToast} from '../../../ui/Toast';
import {kitSubject} from '../../atlas/v7/model';
import {countByFilter,dueBySlug,filterWord,groupBySubject,matchesFilter,matchesSearch,nowLine,orderPaths,ownPaths,pathFilters,scheduleTone,type PathFilter} from './pathsModel';
import {DeletePathSheet} from './DeletePathSheet';
import './paths.css';

const newPathModule=createLazyModule(()=>import('./NewPathSheet'));
const PAGE=20;

/** The Paths · Cards · Atlas hub tabs (OD4): the library and the Atlas are one tap from Paths. */
export function PathsTabs({current}:{current:'paths'|'cards'|'atlas'}){
 if(useOsNavigation())return <StudyTabs current={current}/>;
 return <nav className="v7-hub-tabs" aria-label="Paths sections">
  <Link to="/projects" aria-current={current==='paths'?'page':undefined}>Paths</Link>
  <Link to="/cards" aria-current={current==='cards'?'page':undefined}>Cards</Link>
  <Link to="/atlas" aria-current={current==='atlas'?'page':undefined}>Atlas</Link>
 </nav>;
}

function PathCard({project,due,pinnedCount,selected}:{project:ProjectSummary;due:number;pinnedCount:number;selected?:string}){
 const studyRepair=useStudyUi();
 const signature=useSignatureElement('path',project.slug,'list'),sharedNavigation=useSignatureNavigation();
 const readingIntent=useReadingIntent()(project.slug);
 const subject=kitSubject(project.subject?.name??''),klass=subjectClass(subject),update=useUpdateProject(),notify=useToast();
 const schedule=scheduleTone(project.scheduleHeadline),href='/p/'+encodeURIComponent(project.slug);
 async function change(patch:{pinned?:boolean;status?:ProjectStatus},message:string,undo:{pinned?:boolean;status?:ProjectStatus}){
  if(patch.pinned&&pinnedCount>=4){notify('At most four paths can be pinned. Unpin one first.',{tone:'danger'});return;}
  try{
   await update.mutateAsync({id:project.id,patch});
   notify(message,{tone:'success',action:{label:'Undo',onClick:()=>{void update.mutateAsync({id:project.id,patch:undo}).catch(()=>notify('Could not undo',{tone:'danger'}));}}});
  }catch(error){notify(error instanceof Error?error.message:'Could not update this path',{tone:'danger'});}
 }
 const restoreDeleted=useRestoreDeletedProject();
 const [deleting,setDeleting]=useState<'trash'|'purge'|null>(null);
 const deleteItem={label:'Delete…',icon:<Trash2 aria-hidden="true"/>,onClick:()=>setDeleting('trash')};
 const items=project.deletion
  ?[{label:'Restore',icon:<RotateCcw aria-hidden="true"/>,onClick:()=>{void restoreDeleted.mutateAsync(project.id)
     .then(()=>notify('Path restored',{tone:'success'}),(error:unknown)=>notify(error instanceof Error?error.message:'Could not restore this path',{tone:'danger'}));}},
    {label:'Delete now',icon:<Trash2 aria-hidden="true"/>,onClick:()=>setDeleting('purge')}]
  :project.status==='archived'
  ?[{label:'Restore',icon:<RotateCcw aria-hidden="true"/>,onClick:()=>{void change({status:'active'},'Path restored',{status:'archived'});}},deleteItem]
  :[
   {label:project.pinned?'Unpin':'Pin',icon:project.pinned?<PinOff aria-hidden="true"/>:<Pin aria-hidden="true"/>,onClick:()=>{void change({pinned:!project.pinned},project.pinned?'Path unpinned':'Path pinned',{pinned:!!project.pinned});}},
   project.status==='paused'
    ?{label:'Resume',icon:<Play aria-hidden="true"/>,onClick:()=>{void change({status:'active'},'Path resumed',{status:'paused'});}}
    :{label:'Pause',icon:<Pause aria-hidden="true"/>,onClick:()=>{void change({status:'paused'},'Path paused',{status:project.status});}},
   ...(project.status!=='done'?[{label:'Mark done',icon:<CircleCheck aria-hidden="true"/>,onClick:()=>{void change({status:'done'},'Path marked done',{status:project.status});}}]:[]),
   {label:'Archive',icon:<Archive aria-hidden="true"/>,onClick:()=>{void change({status:'archived'},'Path archived',{status:project.status});}},
   deleteItem,
  ];
 return <li className={'v7-paths-card '+klass} data-path={project.slug} data-v7-signature={signature} data-v7-layer="raised">
  <Link className="v7-paths-cover" to={href} viewTransition={sharedNavigation} {...readingIntent} tabIndex={-1} aria-hidden="true"><Emblem subject={subject} seed={project.id} size={72} animate={false}/></Link>
  <div className="v7-paths-body">
   <div className="v7-paths-title-row">
    <Link className="v7-paths-title v7-target" data-v7-state="card" to={href} viewTransition={sharedNavigation} {...readingIntent}
     aria-current={selected===project.slug?'page':undefined}>{project.title}</Link>
    <RowMenu label={'More for '+project.title} title={project.title} items={items}/>
   </div>
   <p className="v7-paths-subject"><SubjectMark subject={subject}/><span>{project.subject?.name??'Unassigned'}</span>{project.pinned&&<span className="v7-paths-pinned"> · Pinned</span>}</p>
   <p className="v7-paths-now">{project.deletion?'Erased permanently on '+new Date(project.deletion.purgeAfter).toLocaleDateString(undefined,{day:'numeric',month:'short'}):nowLine(project)}</p>
   <div className="v7-paths-meter"><span role="meter" aria-label={project.title+' checkpoints demonstrated'} aria-valuemin={0} aria-valuemax={Math.max(1,project.total)} aria-valuenow={project.done}
    aria-valuetext={project.done+' of '+project.total}><span style={{width:(project.total?Math.min(100,project.done/project.total*100):0)+'%'}}/></span>
    <small>{project.done} of {project.total}</small></div>
   <div className="v7-paths-chips">
    {schedule&&<StatusBadge tone={schedule.tone}>{schedule.text}</StatusBadge>}
    {due>0&&<Link className="v7-paths-due v7-target" data-v7-state="chip" to={studyRepair?reviewHref({kind:'path',id:project.id}):'/review?path='+encodeURIComponent(project.slug)} aria-label={'Review '+due+' due on '+project.title}>{due} due</Link>}
    {project.status==='paused'&&<StatusBadge tone="warning">Paused</StatusBadge>}
   </div>
  </div>
  {deleting&&<DeletePathSheet project={project} mode={deleting} onClose={()=>setDeleting(null)}/>}
 </li>;
}

/** PLAN §6.8: the Paths hub. Search, status chips, path cards with cover, meter and chips, and "Start a new path". */
export default function PathsV7({embedded=false,selected}:{embedded?:boolean;selected?:string}={}){
 const online=useOnline();
 const studyRepair=useStudyUi();
 const animate=useBaseSurfaceMotion();
 const projects=useProjects(),decks=useDeckTree(),location=useLocation(),navigate=useNavigate();
 const [filtersOpen,setFiltersOpen]=useState(false);
 const [filter,setFilter]=useState<PathFilter>('active'),[query,setQuery]=useState(''),[limit,setLimit]=useState(PAGE);
 // N299: archived paths and paths in Deleted come from their own owner-checked list (the library read hides them);
 // its rows carry the deletion, so they replace any copy the library read returned.
 const archived=useArchivedProjects(Boolean(projects.data));
 const all=useMemo(()=>{
  const hidden=new Map((archived.data??[]).map(row=>[row.id,row]));
  const ids=new Set((projects.data??[]).map(row=>row.id));
  return ownPaths(projects.data&&[...projects.data.map(row=>hidden.get(row.id)??row),...(archived.data??[]).filter(row=>!ids.has(row.id))]);
 },[projects.data,archived.data]);
 // N299: whenever Paths opens or the app returns to it, erase paths whose 7 days in Deleted are over and remove
 // purged files still pending (sweepDeletedPaths drains bounded batches and never runs twice at once per owner).
 const queries=useQueryClient(),loaded=Boolean(projects.data),owner=authOwner()??'demo';
 useEffect(()=>{
  if(!loaded||!online)return;
  const sweep=()=>{void sweepDeletedPaths(getApi(),owner).then(result=>{if(result.purged>0)void queries.invalidateQueries();},()=>{});};
  const onVisible=()=>{if(document.visibilityState==='visible')sweep();};
  sweep();
  document.addEventListener('visibilitychange',onVisible);
  return ()=>document.removeEventListener('visibilitychange',onVisible);
 },[loaded,online,owner,queries]);
 const counts=useMemo(()=>countByFilter(all),[all]);
 const due=useMemo(()=>dueBySlug(decks.data),[decks.data]);
 const visible=useMemo(()=>orderPaths(all.filter(row=>matchesFilter(row,filter)&&matchesSearch(row,query))),[all,filter,query]);
 const shown=visible.slice(0,limit),groups=groupBySubject(shown);
 const pinned=all.filter(row=>row.pinned&&row.status!=='archived').length;
 const creating=location.pathname==='/projects/new';
 // Files chosen in Search stay in Search. Back and Close return to that history entry, not to Study paths.
 const fromSearch=creating&&isFlagOn('fileIntake')&&!!location.state?.v7SearchFocus&&window.history.state?.idx>0;
 const Tag=embedded?'section':'main';
 const results=visible.length===0?(all.length===0
   ?<EmptyMoment art="paths" title="Every proof starts somewhere" action={{label:'Start a new path',to:'/projects/new'}}>Start a path and your tutor will plan it with you.</EmptyMoment>
   :query.trim()?<EmptyMoment title={'No paths match “'+query.trim()+'”'} action={{label:'Clear search',onClick:()=>setQuery('')}}/>
   :<EmptyMoment title={'Nothing '+filterWord[filter].toLowerCase()+'.'}/>)
  :<div className="v7-paths-groups">{groups.map(group=><section key={group.key} className="v7-paths-group" aria-label={group.subject+' paths'}>
    {group.heading&&<h2 className={'v7-eyebrow v7-paths-heading '+subjectClass(kitSubject(group.subject))}><SubjectMark subject={kitSubject(group.subject)}/>{group.subject}</h2>}
    <ul className="v7-paths-list">{group.items.map(project=><PathCard key={project.id} project={project} due={due.get(project.slug)??0} pinnedCount={pinned} selected={selected}/>)}</ul>
   </section>)}</div>;
 return <Tag id={embedded?undefined:'main-content'} className="v7-page v7-paths" aria-label="Paths">
  {v12On()?<StudySectionHeader title="Paths"><div className="study-hub-search"><input type="search" className="v7-field" aria-label="Search paths and checkpoints" placeholder="Search paths" value={query} onChange={event=>{setQuery(event.target.value);setLimit(PAGE);}}/><BarSlot icon="filter" label="Filter paths" aria-haspopup="dialog" onClick={()=>setFiltersOpen(true)}/></div></StudySectionHeader>:<HubHeader title="Paths">
   <PathsTabs current="paths"/>
   <input type="search" className="v7-field" aria-label="Search paths and checkpoints"
    placeholder="Search paths" value={query} onChange={event=>{setQuery(event.target.value);setLimit(PAGE);}}/>
  </HubHeader>}
  {v12On()?<Sheet title="Path filters" open={filtersOpen} onClose={()=>setFiltersOpen(false)}>{(all.length>0||projects.isPending)&&<RadioGroup label="Path status" className="v7-paths-filters" value={filter}
   onChange={item=>{setFilter(item);setLimit(PAGE);}}
   options={pathFilters.filter(item=>item!=='deleted'||counts.deleted>0||filter==='deleted')
    .map(item=>({value:item,className:'v7-filter-chip',children:filterWord[item]+(counts[item]>0?' '+counts[item]:'')}))}/>}</Sheet>:(all.length>0||projects.isPending)&&<RadioGroup label="Path status" className="v7-paths-filters" value={filter}
   onChange={item=>{setFilter(item);setLimit(PAGE);}}
   options={pathFilters.filter(item=>item!=='deleted'||counts.deleted>0||filter==='deleted')
    .map(item=>({value:item,className:'v7-filter-chip',children:filterWord[item]+(counts[item]>0?' '+counts[item]:'')}))}/>}
  {!projects.data&&(!online?<p className="v7-paths-empty">Connect to load Paths on this device.</p>
   :projects.isPending?<><Skeleton/><Skeleton/></>:<div role="alert" className="v7-paths-empty"><p>Erratum: your paths didn’t load. Try again.</p><Button onClick={()=>{void projects.refetch();}}>Try again</Button></div>)}
  {projects.data&&<>
   <p className="v7-sr-only" aria-live="polite">{visible.length} {visible.length===1?'path':'paths'} shown</p>
   {animate?<div key={filter} data-v7-panel-motion="" data-motion-opacity="">{results}</div>:results}
   {shown.length<visible.length&&<Button className="v7-paths-moreButton" onClick={()=>setLimit(value=>value+PAGE)}>Show {Math.min(PAGE,visible.length-shown.length)} more</Button>}
  </>}
  {filter==='active'&&all.length>0&&<Link className="v7-paths-new" to="/projects/new"><Plus aria-hidden="true"/><span>Start a new path</span></Link>}
  {creating&&<LazyOverlay title="New path" onClose={()=>fromSearch?navigate(-1):navigate('/projects')} historyEntry={fromSearch} source={newPathModule} bodyProps={{}}/>}
 </Tag>;
}
