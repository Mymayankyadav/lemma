import AiInbox from '../AiInbox';
import MoneyInbox from '../../../app/v7/MoneyInbox';
import {LifeInbox} from '../../life/web/LifeInbox';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {Disclosure} from '../../../ui/v7/Disclosure';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {useAtlasModel} from '../../../data/adaptive/atlas-api';
import {SuggestedLinks} from '../../adaptive/panels/SuggestedLinks';
import {Illustration} from '../../../ui/v7/Illustration';
import {fromEdge} from '../../../ui/v7/edges';
import {nameCodes} from '../../../lib/codeNames';
import {useHapticsSetting} from '../../../ui/v7/useHapticsSetting';
import {useCallback,useEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {Link,useSearchParams} from 'react-router';
import {Check,GalleryVerticalEnd,LayoutList,Link as LinkIcon,Unlink,Minus,MoveRight,Pencil,Plus,X} from 'lucide-react';
import {useProject,useProjects,useProposals,useSettings} from '../../../data/hooks';
import type {Proposal,ProjectSummary} from '../../../data/types';
import {DetailHeader} from '../../../app/v7/PageHeaders';
import {v12On} from '../../../ui/v12/flag';
import {V12Icon} from '../../../ui/v12/icons';
import {ActionMenu} from '../../../ui/v8/ActionMenu';
import {Button,Checkbox,IconButton,Segmented,Sheet,Skeleton} from '../../../ui/v7/components';
import {Tag} from '../../../ui/v7/KitPrimitives';
import {Emblem} from '../../../ui/v7/Emblem';
import {subjectClass} from '../../../ui/v7/Subject';
import {MathText} from '../../../ui/MathText';
import {haptic} from '../../../ui/v7/haptics';
import {noteKindText} from '../../../lib/labels';
import {spokenMath} from '../../../lib/plain-math';
import {kitSubject} from '../../atlas/v7/model';
import {CardEditorSheet} from '../../cards/v7/CardEditorSheet';
import {proposalCitations} from '../v6/Evidence';
import {firstProposalFrontLine} from '../frontPreview';
import {planReviewNodes} from '../../plan-proposal/nodes';
import {changeRows,groupBySession,isCardProposal,isPlanProposal,mergeOrder,miniWindow,sameSession,skipFirst,swipeIntent,swipeStyle,type ChangeIcon,type Decision} from './inboxModel';
import {useInboxDecisions} from './useInboxDecisions';
import {useInboxKeys,type InboxKeyAction} from './useInboxKeys';
import {useMinWidth} from '../../../app/v7/useMinWidth';
import {ShortcutHint} from '../../../ui/KeyHints';
import {useMotionReduced} from '../../../ui/v7/effects';
import '../../project/v7/learning.css';
import './inbox.css';

const changeIcon:Record<ChangeIcon,typeof Plus>={add:Plus,link:LinkIcon,unlink:Unlink,edit:Pencil,remove:Minus,move:MoveRight};
const isCloze=(p:Proposal)=>(p.card?.type??p.cardEdit?.type)==='cloze';
const faces=(p:Proposal)=>p.kind==='card_edit'&&p.cardEdit?{front:p.cardEdit.front??p.cardEdit.current.front,back:p.cardEdit.back??p.cardEdit.current.back,kind:'Edit to N'+p.cardEdit.note_no}
 :{front:p.card?.front??'',back:p.card?.back??'',kind:noteKindText(p.card?.kind??'other')};

export function ProposalQueueButton({proposal,title,current,onClick}:{proposal:Proposal;title:string;current:boolean;onClick:()=>void}){
 const front=firstProposalFrontLine(faces(proposal).front);
 const context=title+(proposal.sessionNumber!==null?' · Session '+proposal.sessionNumber:'');
 return <button type="button" aria-current={current?'true':undefined}
  aria-label={(spokenMath(front)||'Card proposal')+' · '+context} onClick={onClick}>
  <span><MathText source={front} cloze={isCloze(proposal)?{ord:1,revealed:true}:undefined}/></span><small>{context}</small>
 </button>;
}

/** The top card: the review-card design with its subject and session, the type as an eyebrow, front, hairline, back, and
 *  "Why this card?". Swipe right approves, left rejects, up skips; below the threshold it springs back. */
function TopCard({proposal,project,onDecide,onSkip,haptics,stamped}:{proposal:Proposal;project:ProjectSummary|undefined;onDecide:(action:Decision)=>void;onSkip:()=>void;haptics:boolean;
 /** N131 · L-07: a decision made with a button or key stamps the card before it leaves. */stamped?:'Approve'|'Reject'}){
 const [drag,setDrag]=useState({dx:0,dy:0}),start=useRef<{x:number;y:number;t:number}|null>(null),ref=useRef<HTMLElement>(null),dragged=useRef(false);
 const face=faces(proposal),subject=kitSubject(project?.subject.name??''),citations=proposalCitations(proposal);
 const width=ref.current?.offsetWidth??340,style=swipeStyle(drag.dx,width);
 const down=(event:ReactPointerEvent<HTMLElement>)=>{if((event.target as HTMLElement).closest('button,a')||fromEdge(event.clientX))return;dragged.current=false;start.current={x:event.clientX,y:event.clientY,t:performance.now()};event.currentTarget.setPointerCapture(event.pointerId);};
 const move=(event:ReactPointerEvent<HTMLElement>)=>{const origin=start.current;if(origin)setDrag({dx:event.clientX-origin.x,dy:Math.min(0,event.clientY-origin.y)});};
 const up=(event:ReactPointerEvent<HTMLElement>)=>{
  const origin=start.current;start.current=null;if(!origin)return;
  const dx=event.clientX-origin.x,dy=event.clientY-origin.y,ms=Math.max(1,performance.now()-origin.t);
  // A drag that began on "Why this card?" must not also toggle it.
  dragged.current=Math.hypot(dx,dy)>8;
  const intent=swipeIntent(dx,dy,width,dx/ms,dy/ms);
  setDrag({dx:0,dy:0});
  if(intent==='skip'){haptic('snap',haptics);onSkip();}
  else if(intent)onDecide(intent);
 };
 return <article ref={ref} className={'v7-inbox-card '+subjectClass(subject)} aria-label={'Proposed card · '+face.kind+' · '+(project?.title??proposal.projectSlug)} data-proposal={proposal.id} data-word={style.word??undefined}
  style={{transform:drag.dx||drag.dy?`translate(${drag.dx}px,${drag.dy}px) rotate(${style.rotate}deg)`:undefined,['--inbox-wash' as string]:String(style.wash)}}
  onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={()=>{start.current=null;setDrag({dx:0,dy:0});}}
  onClickCapture={event=>{if(dragged.current){event.preventDefault();event.stopPropagation();dragged.current=false;}}}>
  {stamped?<span className="v7-inbox-wash" data-word={stamped} data-stamped="" aria-hidden="true" style={{['--inbox-wash' as string]:'1'}}><span className="v7-inbox-stamp">{stamped==='Approve'?<Check/>:<X/>}{stamped}</span></span>
  :style.word&&<span className="v7-inbox-wash" data-word={style.word} aria-hidden="true"><span className="v7-inbox-stamp">{style.word==='Approve'?<Check/>:<X/>}{style.word}</span></span>}
  <div className="v7-inbox-card-head"><Tag subject={subject}/><span className="v7-meta">{project?.title??proposal.projectSlug}{proposal.sessionNumber!==null?' · Session '+proposal.sessionNumber:''}</span></div>
  <p className="v7-eyebrow">{face.kind}</p>
  <div className="v7-inbox-front"><MathText source={face.front} cloze={isCloze(proposal)?{ord:1,revealed:true}:undefined}/></div>
  <hr/>
  <div className="v7-inbox-back"><MathText source={face.back}/></div>
  {(proposal.reason||citations.length>0)&&<Disclosure label="Why this card?">
   {proposal.reason&&<p>{nameCodes(proposal.reason)}</p>}
   {citations.length>0&&<p className="v7-meta">{citations.map(item=>item.source+(item.pages?' · p. '+item.pages:'')).join('; ')}</p>}
  </Disclosure>}
 </article>;
}

function MiniMap({proposal}:{proposal:Proposal}){
 const project=useProject(proposal.projectSlug);
 const nodes=useMemo(()=>planReviewNodes(proposal.plan,proposal.planChange,project.data?.checkpoints??[]),[proposal,project.data]);
 const changed=useMemo(()=>new Set(nodes.filter(node=>node.change).map(node=>node.code)),[nodes]);
 const shown=miniWindow(nodes,changed);
 if(!shown.length)return null;
 return <ol className="v7-inbox-mini" aria-label="Where the change sits">{shown.map(node=><li key={node.code} data-change={node.change??undefined}>
  <span className="v7-inbox-mini-node" aria-hidden="true"/><span>{node.title}</span>{node.change&&<small>{node.change==='added'?'Added':'Changed'}</small>}
 </li>)}</ol>;
}
function PlanCard({proposal,project,onDecide}:{proposal:Proposal;project:ProjectSummary|undefined;onDecide:(action:Decision)=>void}){
 const subject=kitSubject(project?.subject.name??''),detail=useProject(proposal.projectSlug);
 const titles=new Map((detail.data?.checkpoints??[]).map(cp=>[cp.code,cp.title]));
 const rows=proposal.planChange?changeRows(proposal.planChange.ops,code=>titles.get(code)??code):[];
 const count=proposal.plan?.checkpoints.length??0;
 return <li className={'v7-inbox-plan '+subjectClass(subject)}>
  <div className="v7-inbox-plan-head">
   <span className="v7-inbox-plan-cover" aria-hidden="true"><Emblem subject={subject} seed={project?.id??proposal.projectSlug} size={56} animate={false}/></span>
   <div><h2>{project?.title??proposal.projectSlug}</h2><small>{(proposal.kind==='plan'?'New plan':'Plan change')+(proposal.sessionNumber!==null?' · from Session '+proposal.sessionNumber:'')}</small></div>
  </div>
  <h3 className="v7-eyebrow">What changes</h3>
  {rows.length?<ul className="v7-inbox-changes">{rows.map((row,index)=>{const Icon=changeIcon[row.icon];return <li key={index}><Icon aria-hidden="true"/><span>{row.text}</span></li>;})}</ul>
   :<p className="v7-meta">{count?count+' checkpoints in a new plan':'No checkpoint changes'}</p>}
  <MiniMap proposal={proposal}/>
  {proposal.reason&&<><h3 className="v7-eyebrow">Why</h3><p className="v7-inbox-reason">{nameCodes(proposal.reason)}</p></>}
  <div className="v7-inbox-plan-actions">
   <Button onClick={()=>onDecide('reject')}>Reject</Button>
   <Button variant="primary" onClick={()=>onDecide('approve')}>Approve</Button>
   <Link className="v7-button v7-ghost" to={'/proposals/'+encodeURIComponent(proposal.id)}><span>Compare whole plan</span></Link>
  </div>
 </li>;
}

/** N131 · L-07: how long a stamped card stays before it leaves (the stamp lands in the first 220 ms). */
export const STAMP_MS=360;
function InboxZero(){return <><h2>Inbox zero</h2><p>Your tutor's next proposals will appear here.</p></>;}
function AtlasCardEnd(){
 const atlas=useAtlasModel(),pending=atlas.data?.links.filter(row=>row.status==='proposed').length;
 if(atlas.isSuccess&&pending===0)return <InboxZero/>;
 return <><h2>All card proposals reviewed</h2>
  {pending?<button type="button" className="v7-button v7-secondary" onClick={()=>document.getElementById('atlas-link-proposals')?.focus()}>Review {pending} Atlas {pending===1?'link':'links'}</button>:
   <><p role="status">{atlas.isError?'Atlas proposals could not be checked.':'Checking Atlas proposals…'}</p>
    {atlas.isError&&<Button onClick={()=>{void atlas.refetch();}}>Retry Atlas proposals</Button>}</>}
 </>;
}
function CardInboxEnd({plans}:{plans:number}){
 if(plans>0)return <><h2>All card proposals reviewed</h2><Link className="v7-button v7-secondary" to="/proposals?tab=plan">Review {plans} {plans===1?'plan':'plans'}</Link></>;
 return isFlagOn('atlasV3')?<AtlasCardEnd/>:<InboxZero/>;
}
/** PLAN §6.10 Inbox: a triage stack for cards (swipe, buttons or keys), a list view for batches, and plan cards. */
export default function InboxV7(){
 const [params]=useSearchParams();
 // Demo proposals have their own local decisions and Undo. AI requests need a
 // signed-in workspace, while the read-only Approval rules demo remains available.
 const ai=isFlagOn('aiInbox')&&(getMode()!=='demo'||params.get('view')==='approval-rules');
 return ai?<AiInbox/>:<LegacyInboxV7/>;
}
function LegacyInboxV7(){
 const uiBeta=useSurfaceBeta();
 const v8=isFlagOn('v8Look');
 const studyRepair=useStudyUi();
 const repair=studyRepair;
 const query=useProposals(),projects=useProjects(),settings=useSettings();
 const [params,setParams]=useSearchParams(),tab=params.get('tab')==='plan'?'plan':'cards',list=params.get('view')==='list';
 const [order,setOrder]=useState<string[]>([]),[editing,setEditing]=useState<Proposal|null>(null),[batch,setBatch]=useState<Proposal[]|null>(null);
 const [selected,setSelected]=useState<ReadonlySet<string>>(()=>new Set());
 const [search,setSearch]=useState('');
 // AW6: Lemma's Haptics switch lives in settings.ui (this read settings.haptics, which is never set, so the switch was ignored).
 const haptics=useHapticsSetting();
 const onUndo=useCallback((ids:string[])=>setOrder(previous=>[...ids,...previous.filter(id=>!ids.includes(id))]),[]);
 const onSettled=useCallback(()=>{void query.refetch();},[query]);
 const {held,decide}=useInboxDecisions({onUndo,onSettled});
 const desk=useMinWidth(600);
 const bySlug=useMemo(()=>new Map((projects.data??[]).map(row=>[row.slug,row])),[projects.data]);
 const all=useMemo(()=>(query.data??[]).filter(p=>!held.has(p.id)),[query.data,held]);
 const cards=useMemo(()=>all.filter(isCardProposal),[all]),plans=useMemo(()=>all.filter(isPlanProposal),[all]);
 const cardEnd=repair?<CardInboxEnd plans={plans.length}/>:<InboxZero/>;
 useEffect(()=>{setOrder(previous=>mergeOrder(previous,cards.map(p=>p.id)));},[cards]);
 const queue=useMemo(()=>{const byId=new Map(cards.map(p=>[p.id,p]));return mergeOrder(order,cards.map(p=>p.id)).map(id=>byId.get(id)!).filter(Boolean);},[order,cards]);
 const requestedCard=params.get('card'),opened=useRef<string|null>(null);
 useEffect(()=>{
  if(!requestedCard){opened.current=null;return;}
  if(opened.current===requestedCard||!cards.some(card=>card.id===requestedCard))return;
  opened.current=requestedCard;
  setOrder(previous=>[requestedCard,...previous.filter(id=>id!==requestedCard)]);
 },[requestedCard,cards]);
 const top=queue[0],peers=sameSession(top,queue);
 // LT7: one card left, so Inbox zero is one decision away: fetch its player in idle time. LT8: the ending is felt only
 // when it happens here (the last card decided), not when an empty Inbox is opened.
 const hadCards=useRef(false);
 if(queue.length>0)hadCards.current=true;
 // Clearing the last card lands with the completion haptic (it used to ride on the Inbox-zero animation).
 const cleared=query.isSuccess&&tab==='cards'&&queue.length===0&&hadCards.current;
 useEffect(()=>{if(cleared)haptic('complete',haptics);},[cleared,haptics]);
 const reduced=useMotionReduced();
 const [stamp,setStamp]=useState<{id:string;word:'Approve'|'Reject'}|null>(null),stampTimer=useRef(0);
 useEffect(()=>()=>window.clearTimeout(stampTimer.current),[]);
 /** N131 · L-07: a single decision by button or key stamps the top card for STAMP_MS first; a swipe has already shown it. */
 const act=useCallback((action:Decision,items?:Proposal[],swiped=false)=>{
  const targets=items??(top?[top]:[]);
  if(!targets.length||stamp)return;
  haptic('decision',haptics);
  if(items||swiped||reduced||!top){decide(targets,action);return;}
  setStamp({id:top.id,word:action==='approve'?'Approve':'Reject'});
  stampTimer.current=window.setTimeout(()=>{setStamp(null);decide(targets,action);},STAMP_MS);
 },[top,decide,haptics,reduced,stamp]);
 const skip=useCallback(()=>setOrder(previous=>skipFirst(mergeOrder(previous,cards.map(p=>p.id)))),[cards]);
 // N150 (bug #1375): one listener from the first commit; an E pressed while the stack loads opens the editor when it shows.
 const onKey=useCallback((action:InboxKeyAction)=>{
  if(!top)return;
  if(action==='approve')act('approve');
  else if(action==='reject')act('reject');
  else if(action==='edit')setEditing(top);
  else skip();
 },[top,act,skip]);
 useInboxKeys({enabled:tab==='cards'&&!list&&!editing&&!batch,ready:!!top,onAction:onKey});
 function setTab(value:string){const next=new URLSearchParams(params);if(value.startsWith('Plans'))next.set('tab','plan');else next.delete('tab');setParams(next);}
 function toggleList(){const next=new URLSearchParams(params);if(list)next.delete('view');else next.set('view','list');setParams(next);setSelected(new Set());}
 const titleOf=(slug:string)=>bySlug.get(slug)?.title??slug;
 const term=v8?search.trim().toLocaleLowerCase():'';
 const matches=(proposal:Proposal)=>!term||[titleOf(proposal.projectSlug),isCardProposal(proposal)?faces(proposal).front:proposal.reason]
  .some(text=>text?.toLocaleLowerCase().includes(term));
 const results=queue.filter(matches),matchingPlans=plans.filter(matches);
 const noMatch=<div className="v7-inbox-empty"><h2>No matching proposals</h2>
  <Button onClick={()=>setSearch('')}>Clear search</Button></div>;
 const tabs=['Cards '+cards.length,'Plans '+plans.length];
 const screens=uiBeta;
 return <main id="main-content" className="v7-page v7-inbox" aria-label="Inbox">
  {/* V12 (frames inbox, inbox-plans): the Cards tab's one bar action is Filters (the filter icon), which holds the stack
      or list view; Plans has none. */}
  <DetailHeader title="Inbox" back="/" action={tab==='cards'?(v12On()
   ?<ActionMenu label="Filters" icon={<V12Icon name="filter"/>} className="v12-slot" items={[{label:list?'Show the stack':'Show as a list',onClick:toggleList}]}/>
   :<IconButton label={list?'Show the stack':'Show as a list'} aria-pressed={list} onClick={toggleList}>{list?<GalleryVerticalEnd aria-hidden="true"/>:<LayoutList aria-hidden="true"/>}</IconButton>):undefined}/>
  <h1 className="v7-sr-only">Inbox</h1>
  <Segmented label="Proposal types" tabs panelId="v7-inbox-panel" options={tabs} value={tab==='plan'?tabs[1]:tabs[0]} onChange={setTab}/>
  <section id="v7-inbox-panel" role="tabpanel" aria-label={tab==='plan'?'Plans':'Cards'} className="v7-inbox-panel">
   {query.isPending&&<Skeleton/>}
   {query.isError&&<div role="alert" className="v7-inbox-empty"><p>Erratum: proposals didn’t load. Try again.</p><Button onClick={()=>{void query.refetch();}}>Try again</Button></div>}
   {v8&&query.isSuccess&&(tab==='plan'?plans.length>0:list&&queue.length>0)&&
    <input type="search" className="v7-field v8-list-search" aria-label="Search proposals" placeholder="Search proposals"
     value={search} onChange={event=>{setSearch(event.currentTarget.value);setSelected(new Set());}}/>}
   {query.isSuccess&&tab==='cards'&&!list&&(top?<div className={desk?'v7-inbox-desk':'v7-inbox-panel'}>
    {desk&&<ol className="v7-inbox-queue" aria-label="Queue">{queue.map(p=><li key={p.id}>
     <ProposalQueueButton proposal={p} title={titleOf(p.projectSlug)} current={p.id===top.id}
      onClick={()=>setOrder(previous=>[p.id,...mergeOrder(previous,cards.map(item=>item.id)).filter(id=>id!==p.id)])}/>
    </li>)}</ol>}
    <div className="v7-inbox-panel">
    <div className="v7-inbox-stack" data-count={Math.min(3,queue.length)}>
     {queue.slice(1,3).reverse().map((p,index,rest)=><div key={p.id} className="v7-inbox-peek" data-depth={rest.length-index} aria-hidden="true"/>)}
     <TopCard key={top.id} proposal={top} project={bySlug.get(top.projectSlug)} onDecide={action=>act(action,undefined,true)} onSkip={skip} haptics={haptics} stamped={stamp?.id===top.id?stamp.word:undefined}/>
    </div>
    <p className="v7-inbox-position" aria-live="polite">1 of {queue.length}</p>
    <div className="v7-inbox-decide" role="group" aria-label="Decide on this card">
     <span><button type="button" className="v7-inbox-round" data-kind="reject" aria-label="Reject" aria-keyshortcuts={screens?'R ArrowLeft':undefined} onClick={()=>act('reject')}><X aria-hidden="true"/>{screens&&<ShortcutHint keys="R / ←"/>}</button><small aria-hidden="true">Reject</small></span>
     <span><button type="button" className="v7-inbox-round" data-kind="edit" aria-label="Edit" aria-keyshortcuts={screens?'E':undefined} onClick={()=>setEditing(top)}><Pencil aria-hidden="true"/>{screens&&<ShortcutHint keys="E"/>}</button><small aria-hidden="true">Edit</small></span>
     <span><button type="button" className="v7-inbox-round" data-kind="approve" aria-label="Approve" aria-keyshortcuts={screens?'A ArrowRight':undefined} onClick={()=>act('approve')}><Check aria-hidden="true"/>{screens&&<ShortcutHint keys="A / →"/>}</button><small aria-hidden="true">Approve</small></span>
    </div>
    {peers.length>1&&<Button variant={screens?'secondary':'ghost'} className="v7-inbox-all" aria-haspopup={v8?undefined:'dialog'}
     onClick={()=>{if(v8)act('approve',peers);else setBatch(peers);}}>
     {v8?`Approve ${peers.length} cards from Session ${top.sessionNumber}`:screens?`Review ${peers.length} cards from Session ${top.sessionNumber}`:`Approve all ${peers.length} from Session ${top.sessionNumber}`}
    </Button>}
    {!screens&&<p className="v7-fine-pointer-hint">Keys: A or Right approves, R or Left rejects, E edits, Up skips to the end.</p>}
   </div></div>:<div className="v7-inbox-empty v7-inbox-zero"><Illustration name="inbox" className="v7-inbox-zero-art"/>{cardEnd}</div>)}
   {query.isSuccess&&tab==='cards'&&list&&(results.length?<>
    {groupBySession(results,titleOf).map(group=><section key={group.key} className="v7-inbox-group" aria-label={group.label}>
     <h2 className="v7-eyebrow">{group.label} · {group.items.length}</h2>
     <ul>{group.items.map(p=>{const front=firstProposalFrontLine(faces(p).front);return <li key={p.id}>
      <Checkbox accessibleName={spokenMath(front)||'Card proposal'} label={<MathText source={front} cloze={isCloze(p)?{ord:1,revealed:true}:undefined}/>}
       checked={selected.has(p.id)} onChange={checked=>setSelected(previous=>{const next=new Set(previous);if(checked)next.add(p.id);else next.delete(p.id);return next;})}/>
     </li>;})}</ul>
    </section>)}
    {!!selected.size&&<div className="v7-inbox-batch" role="group" aria-label="Batch decision">
     <Button disabled={!selected.size} onClick={()=>{act('reject',queue.filter(p=>selected.has(p.id)));setSelected(new Set());}}>{'Reject '+selected.size}</Button>
     <Button variant="primary" disabled={!selected.size} onClick={()=>{act('approve',queue.filter(p=>selected.has(p.id)));setSelected(new Set());}}>{'Approve '+selected.size}</Button>
    </div>}
   </>:term&&queue.length?noMatch:<div className="v7-inbox-empty v7-inbox-zero"><Illustration name="inbox" className="v7-inbox-zero-art"/>{cardEnd}</div>)}
   {query.isSuccess&&tab==='plan'&&(matchingPlans.length?<ul className="v7-inbox-plans">{matchingPlans.map(p=><PlanCard key={p.id} proposal={p} project={bySlug.get(p.projectSlug)} onDecide={action=>act(action,[p])}/>)}</ul>
    :term&&plans.length?noMatch:<div className="v7-inbox-empty v7-inbox-zero"><Illustration name="inbox" className="v7-inbox-zero-art"/><h2>No plan changes</h2><p>When your tutor proposes a plan or a change, it appears here.</p>
      {v8&&<Link className="v7-button v7-secondary" to="/projects">Open Paths</Link>}</div>)}
  </section>
  {isFlagOn('money')&&<MoneyInbox/>}
  {(isFlagOn('life')||isFlagOn('lifeCapture'))&&<LifeInbox collections={isFlagOn('life')} captures={isFlagOn('lifeCapture')}/>}
  <Sheet open={!!batch} onClose={()=>setBatch(null)} title={'Approve '+(batch?.length??0)+' cards?'}
   footer={<><Button variant="ghost" onClick={()=>setBatch(null)}>Cancel</Button><Button variant="primary" onClick={()=>{if(batch)act('approve',batch);setBatch(null);}}>{'Approve '+(batch?.length??0)}</Button></>}>
   <ul className="v7-inbox-batchlist">{batch?.map(p=><li key={p.id}><MathText source={firstProposalFrontLine(faces(p).front)} cloze={isCloze(p)?{ord:1,revealed:true}:undefined}/></li>)}</ul>
   <p className="v7-meta">You can undo for 6 seconds after approving.</p>
  </Sheet>
  {editing&&editing.card&&<CardEditorSheet open onClose={()=>setEditing(null)} busy={false} submitLabel="Save and approve" lockPath
   initial={{noteId:'',noteNo:0,front:editing.card.front,back:editing.card.back,type:editing.card.type,kind:editing.card.kind,tags:editing.card.tags??[],status:'active',origin:editing.origin,
    projectSlug:editing.projectSlug,checkpointCode:editing.card.checkpoint??null,sessionNumber:editing.sessionNumber,sourceShort:editing.card.source??null,pageLabel:editing.card.page??null}}
   onSubmit={value=>{const target=editing;setEditing(null);haptic('decision',haptics);decide([target],'approve',{front:value.front,back:value.back,type:value.type,kind:value.kind});}}/>}
  {editing&&!editing.card&&editing.cardEdit&&<CardEditorSheet open onClose={()=>setEditing(null)} busy={false} submitLabel="Save and approve" lockPath
   initial={{noteId:'',noteNo:editing.cardEdit.note_no,front:faces(editing).front,back:faces(editing).back,type:editing.cardEdit.type??'basic',kind:'other',tags:[],status:'active',origin:editing.origin,
    projectSlug:editing.projectSlug,checkpointCode:null,sessionNumber:editing.sessionNumber,sourceShort:null,pageLabel:null}}
   onSubmit={value=>{const target=editing;setEditing(null);haptic('decision',haptics);decide([target],'approve',{front:value.front,back:value.back,type:value.type,kind:value.kind});}}/>}
 <SuggestedLinks/></main>;
}
