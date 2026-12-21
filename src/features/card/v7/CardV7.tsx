import {LemmaError,type LemmaApi,type NoteCommentGuard} from '../../../data/api';
import {authGeneration,authOwner,onAccountChange} from '../../../data/authBoundary';
import {getApi} from '../../../data';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {Dock} from '../../../ui/v7/Dock';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {useLocation,useNavigate,useParams,Link} from 'react-router';
import {MoreHorizontal,Pause,Play,Trash2,BookOpen} from 'lucide-react';
import {useAddComment,useCard,useDismissComment,useProjects,useSetNoteStatus,useSettings,useUpdateNote} from '../../../data/hooks';
import {DetailHeader} from '../../../app/v7/PageHeaders';
import {useSignatureElement,useSignatureNavigation} from '../../../app/v7/signatureTransition';
import {isFlagOn} from '../../../flags';
import {plainMath} from '../../../lib/plain-math';
import {Margin} from '../../../app/v7/Margin';
import {Button,IconButton,Sheet,Skeleton,StatTile} from '../../../ui/v7/components';
import {ActionSheet} from '../../../ui/v7/ActionSheet';
import {StatusBadge} from '../../../ui/v7/Status';
import {GradeBadge,gradeOf} from '../../../ui/v7/grades';
import {Tag} from '../../../ui/v7/KitPrimitives';
import {subjectClass} from '../../../ui/v7/Subject';
import {MathText} from '../../../ui/MathText';
import {formatInterval,formatShortDate,ownerZone} from '../../../lib/format';
import {clientName,noteKindText} from '../../../lib/labels';
import {useToast} from '../../../ui/Toast';
import {useUndo} from '../../../ui/v8';
import {kitSubject} from '../../atlas/v7/model';
import {CardEditorSheet} from '../../cards/v7/CardEditorSheet';
import type {EditorValue} from '../../cards/Editor';
import {openStudyTarget} from '../../review-run/v7/scopedRound';
import {startExactCard} from '../../review-run/v6/adapter';
import {RecallChart} from './RecallChart';
import {gradeKey,recallNow,recallSeries} from './recallModel';
import '../../project/v7/learning.css';
import '../../cards/v7/cards.css';
const gradeWord=['Again','Hard','Good','Easy'];

const confidenceWord={sure:'Sure',unsure:'Unsure',guess:'Guess'} as const;

/** PLAN §6.11 Card detail: the card as in a review, Memory (three stats over a real recall chart), History, notes for the tutor,
 *  and a sticky bar: "Review now" when the card is due, and "Edit card" (V38). */
export default function CardV7({selectedNo}:{selectedNo?:number}={}){
 const studyRepair=useStudyUi();
 const v8=isFlagOn('v8Look'),undo=useUndo();
 const signature=useSignatureElement('review'),sharedNavigation=useSignatureNavigation();
 const {no='0'}=useParams(),number=selectedNo??Number(no),query=useCard(number),projects=useProjects(),settings=useSettings(),notify=useToast(),navigate=useNavigate();
 const update=useUpdateNote(),status=useSetNoteStatus(),add=useAddComment(),dismiss=useDismissComment();
 const [editing,setEditing]=useState(false),[more,setMore]=useState(false),[deleting,setDeleting]=useState(false);
 const [messages,setMessages]=useState<Record<string,{text:string;scope:{adapter:LemmaApi;guard:NoteCommentGuard}}>>({});
 const starting=useRef(false),[reviewing,setReviewing]=useState(false);
 const location=useLocation(),account=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
 const reviewGeneration=useRef(0);
 useLayoutEffect(()=>{
  starting.current=false;setReviewing(false);
  return ()=>{reviewGeneration.current++;};
 },[location.key,number,account]);
 const zone=ownerZone(settings.data),now=useMemo(()=>Date.now(),[]);
 const detail=query.data,note=detail?.note,first=detail?.cards[0],card=first?.state;
 const series=useMemo(()=>detail?recallSeries(detail.history,settings.data,now):null,[detail,settings.data,now]);
 const project=projects.data?.find(row=>row.slug===note?.projectSlug),subject=kitSubject(project?.subject.name??'');
 if(query.isPending)return <main id="main-content" className="v7-page v7-learn" aria-label="Card"><DetailHeader title="Card" back="/cards"/><Skeleton/><Skeleton/></main>;
 if(query.isError||!note)return <main id="main-content" className="v7-page v7-learn" aria-label="Card"><DetailHeader title="Card" back="/cards"/>
  {query.error instanceof LemmaError&&query.error.code==='not_found'?<EmptyMoment heading="h1" title={"Card #"+number+" doesn't exist."} action={{label:'Back to Cards',to:'/cards'}}/>
   :<div role="alert" className="v7-learn-empty"><h1>{navigator.onLine?'Could not open this card.':'You’re offline.'}</h1><Button onClick={()=>{void query.refetch();}}>Try again</Button></div>}</main>;
 const paused=note.status==='suspended';
 const due=note.status==='active'&&!!card&&(card.state===0||Date.parse(card.due)<=now);
 async function reviewNow(){
  if(starting.current)return;
  if(!first?.cardId){notify('This card is unavailable for review.',{tone:'danger'});return;}
  const generation=reviewGeneration.current;
  const current=()=>reviewGeneration.current===generation&&authGeneration()===account;
  starting.current=true;setReviewing(true);
  try{
   const run=studyRepair?await openStudyTarget({kind:'card',id:first.cardId}):await startExactCard(first.cardId);
   if(!current())return;
   if(!run)throw Error('No eligible card');
   navigate('/review/run?run='+encodeURIComponent(run.id),{viewTransition:sharedNavigation,flushSync:sharedNavigation,
    state:sharedNavigation?{reviewPreviewCardNo:number}:undefined});
  }catch{if(current())notify('Could not start review for this card. Check that it is due and you have room in today’s review limit.',{tone:'danger'});}
  finally{if(current()){starting.current=false;setReviewing(false);}}
 }
 const recall=recallNow(card,settings.data,now),target=settings.data?.desiredRetention??.9;
 const intervals=new Map(series?.dots.map(dot=>[dot.at,dot.intervalDays])??[]);
 async function setNoteStatus(next:'active'|'suspended'|'deleted'){
  if(!note||status.isPending)return;
  const adapter=getApi(),ownerId=authOwner(),generation=authGeneration();
  const current=()=>adapter===getApi()&&ownerId===authOwner()&&generation===authGeneration();
  const {noteNo,noteId,status:previous}=note;
  const scope={adapter,guard:{ownerId,generation,noteId,expectedStatus:previous}};
  try{
   await status.mutateAsync({noteNo,status:next,scope});
   if(!current())return;
   setDeleting(false);
   if(v8){
    if(next==='deleted')navigate('/cards');
    undo({
     message:next==='deleted'?'Card deleted':next==='suspended'?'Card paused':'Card resumed',
     apply:()=>{},
     revert:async()=>{
      if(!current())return;
      await status.mutateAsync({noteNo,status:previous,scope:{adapter,guard:{...scope.guard,expectedStatus:next}}});
     },
     onError:()=>{if(current())notify('Could not restore the card.',{tone:'danger'});},
    });
    return;
   }
   if(next!=='deleted'){
    notify(next==='suspended'?'Card paused':'Card resumed',{tone:'success'});
    return;
   }
   navigate('/cards');
   const action=previous==='deleted'?undefined:{
    label:'Undo',
    onClick:()=>{
     if(!current())return;
     const restore={adapter,guard:{...scope.guard,expectedStatus:'deleted' as const}};
     void status.mutateAsync({noteNo,status:previous,scope:restore})
      .then(()=>{if(current())notify('Card restored',{tone:'success'});})
      .catch(()=>{if(current())notify('Could not restore the card.',{tone:'danger'});});
    },
   };
   notify('Card deleted',{tone:'success',action});
  }catch{if(current())notify('Could not update the card.',{tone:'danger'});}
 }
 async function save(value:EditorValue){
  if(!note)return;
  if(value.noteNo!==number||value.noteNo!==note.noteNo||value.noteId!==note.noteId){
   notify('The selected card changed. Your draft is kept; reopen the card you want to edit.',{tone:'danger'});return;
  }
  try{await update.mutateAsync({noteNo:value.noteNo,expectedNoteId:value.noteId,expectedVersion:value.expectedVersion,patch:{front:value.front,back:value.back,type:value.type,kind:value.kind,tags:value.tags}});setEditing(false);notify('Card updated',{tone:'success'});}
  catch(error){notify(error instanceof LemmaError&&error.code==='conflict'
   ?'This card changed on another device. Your draft is kept; reopen the card to compare before saving.'
   :'Could not save the card.',{tone:'danger'});}
 }
 const messageGeneration=authGeneration(),messageOwner=authOwner();
 const messageKey=messageGeneration+':'+note.noteId;
 const message=messages[messageKey]?.text??'';
 function setMessage(value:string){
  if(!note)return;
  const scope={adapter:getApi(),guard:{ownerId:messageOwner,generation:messageGeneration,noteId:note.noteId}};
  setMessages(current=>{
   const next={...current};
   if(value)next[messageKey]={text:value,scope};else delete next[messageKey];
   return next;
  });
 }
 async function comment(){
  const submitted=messages[messageKey];
  if(!note||!submitted?.text.trim()||add.isPending)return;
  try{
   await add.mutateAsync({noteNo:note.noteNo,body:submitted.text.trim(),scope:submitted.scope});
   // A receipt belongs to this card and this edit, even after navigation or more typing.
   setMessages(current=>{
    if(current[messageKey]!==submitted)return current;
    const next={...current};delete next[messageKey];return next;
   });
   notify('Saved for your tutor',{tone:'success'});
  }
  catch{notify('Could not save your note.',{tone:'danger'});}
 }
 const comments=detail.comments.filter(item=>item.status!=='dismissed');
 return <main id="main-content" className={'v7-page v7-learn v7-card-page '+subjectClass(subject)} aria-label="Card">
  <DetailHeader title={isFlagOn('v7Room')?plainMath(note.front):'Card'} back="/cards" action={<IconButton label="More card actions" aria-haspopup="menu" onClick={event=>{event.currentTarget.focus();setMore(true);}}><MoreHorizontal aria-hidden="true"/></IconButton>}/>
  {/* N157 · U1 S11 (flag v7Margin): why this card, its source and its last reviews, beside the page. */}
  <Margin notes={[
   ...(project?[{title:'Why this card',body:<p><Link to={'/p/'+encodeURIComponent(project.slug)+(note.checkpointCode?'/cp/'+encodeURIComponent(note.checkpointCode):'')}>{project.title}</Link>
    {note.sessionNumber!==null&&<> · <Link to={'/s/'+encodeURIComponent(note.projectSlug)+'/'+note.sessionNumber}>{'Session '+note.sessionNumber}</Link></>}{note.origin!=='user'?' · from '+clientName(note.origin):''}</p>}]:[]),
   ...(note.sourceShort?[{title:'Source',body:<p>{note.sourceShort}{note.pageLabel?', p. '+note.pageLabel:''}</p>}]:[]),
   ...(detail?.history.length?[{title:'Last reviews',body:<ul>{[...detail.history].sort((a,b)=>Date.parse(b.reviewedAt)-Date.parse(a.reviewedAt)).slice(0,5).map((row,index)=>
    <li key={row.reviewedAt+index}>{formatShortDate(row.reviewedAt,{zone})} · {gradeWord[row.rating-1]}</li>)}</ul>}]:[]),
  ]}/>
  <h1 className="v7-sr-only">{isFlagOn('v7Room')?plainMath(note.front):'Card in '+(project?.title??'your library')}</h1>
  <article className="v7-card-face" aria-label="Card" data-v7-signature={signature}>
   <div className="v7-card-face-head"><Tag subject={subject}/>{paused&&<StatusBadge tone="warning">Paused</StatusBadge>}</div>
   <p className="v7-eyebrow">{noteKindText(note.kind)}</p>
   <div className="v7-card-face-front"><MathText source={note.front}/></div>
   <hr/>
   <div className="v7-card-face-back"><MathText source={note.back}/></div>
   <div className="v7-learn-chiprow">
    {project&&<Link className="v7-learn-chip v7-learn-link" to={'/p/'+encodeURIComponent(project.slug)+(note.checkpointCode?'/cp/'+encodeURIComponent(note.checkpointCode):'')}>{project.title}</Link>}
    {note.sourceShort&&<span className="v7-learn-chip"><BookOpen aria-hidden="true"/>{note.sourceShort}{note.pageLabel?' · p. '+note.pageLabel:''}</span>}
    {note.sessionNumber!==null&&<Link className="v7-learn-chip v7-learn-link" to={'/s/'+encodeURIComponent(note.projectSlug)+'/'+note.sessionNumber}>{'Session '+note.sessionNumber}</Link>}
    {note.origin!=='user'&&<span className="v7-learn-chip">{'From '+clientName(note.origin)}</span>}
   </div>
  </article>
  <section aria-label="Memory"><h2 className="v7-learn-h2">Memory</h2>
   <div className="v7-card-stats">
    <StatTile label="Next review" value={paused?'Paused':card?.lastReview?formatShortDate(card.due,{zone}):'New'}/>
    <StatTile label="Stability" value={card&&card.stability>0?formatInterval(card.stability):'—'}/>
    <StatTile label="Recall now" value={recall===null?'—':Math.round(recall*100)+'%'}/>
   </div>
   {series?<RecallChart series={series} target={target} zone={zone}/>:<p className="v7-learn-empty">No reviews yet. The recall chart starts after the first review.</p>}
  </section>
  <section aria-label="History"><h2 className="v7-learn-h2">History</h2>
   {detail.history.length?<ul className="v7-learn-list">{[...detail.history].sort((a,b)=>Date.parse(b.reviewedAt)-Date.parse(a.reviewedAt)).slice(0,20).map((row,index)=>{
    const interval=intervals.get(Date.parse(row.reviewedAt));
    return <li key={row.reviewedAt+index} className="v7-card-history" data-grade={gradeKey[row.rating]}>
     <span>{formatShortDate(row.reviewedAt,{zone})}</span><GradeBadge grade={gradeOf(row.rating)}/>
     <small>{[row.confidence?confidenceWord[row.confidence]:null,interval?'next in '+formatInterval(interval):null].filter(Boolean).join(' · ')}</small>
    </li>;})}</ul>:<p className="v7-learn-empty">Not reviewed yet.</p>}
  </section>
  <section aria-label="For your tutor"><h2 className="v7-learn-h2">For your tutor</h2>
   {comments.length>0&&<ul className="v7-learn-list">{comments.map(item=><li key={item.no} className="v7-learn-card">
    <MathText source={item.body}/>
    <div className="v7-learn-chips"><StatusBadge tone={item.status==='addressed'?'success':'info'}>{item.status==='addressed'?'Addressed':'Open'}</StatusBadge>
     <span className="v7-meta">{formatShortDate(item.createdAt,{zone})}</span>
     {item.status==='open'&&<Button small variant="ghost" onClick={()=>{void dismiss.mutateAsync(item.no).then(()=>notify('Note dismissed')).catch(()=>notify('Could not dismiss your note.',{tone:'danger'}));}}>Dismiss</Button>}</div>
   </li>)}</ul>}
   <label className="v7-field-group"><span>Note for your tutor</span><textarea className="v7-field" rows={2} value={message} onChange={event=>setMessage(event.target.value)} placeholder="What is unclear or wrong on this card?"/></label>
   <Button small loading={add.isPending} disabled={!message.trim()} onClick={()=>{void comment();}}>Save note</Button>
  </section>
  {/* V38 (v7 UX audit r3): the pinned primary is "Review now" when the card is due (a round with only this card);
      editing is a secondary action, and Pause / Resume live in the ⋯ menu. */}
  <Dock className={'v7-learn-bar'+(due?'':' v7-learn-bar-single')} role="group" aria-label="Card actions">
   {due&&<Button variant="primary" loading={reviewing} onClick={()=>{void reviewNow();}}>Review now</Button>}
   <Button onClick={()=>setEditing(true)}>Edit card</Button>
  </Dock>
  <ActionSheet open={more} onClose={()=>setMore(false)} title="This card" label="Card actions" items={[
   {label:paused?'Resume card':'Pause card',hint:paused?'Bring it back into reviews':'Keep it out of reviews until you resume',icon:paused?<Play aria-hidden="true"/>:<Pause aria-hidden="true"/>,onClick:()=>{void setNoteStatus(paused?'active':'suspended');}},
   {label:'Delete card',hint:'Its review history is kept',destructive:true,icon:<Trash2 aria-hidden="true"/>,
    onClick:()=>{if(v8)void setNoteStatus('deleted');else setDeleting(true);}},
  ]}/>
  <Sheet surfaceRole="S5" open={deleting} onClose={()=>setDeleting(false)} title="Delete this card?" footer={<><Button variant="ghost" onClick={()=>setDeleting(false)}>Keep card</Button><Button variant="primary" destructive loading={status.isPending} onClick={()=>{void setNoteStatus('deleted');}}>Delete card</Button></>}>
   <p>Its review history is kept, but it leaves your reviews and the library.</p>
  </Sheet>
  {editing&&<CardEditorSheet open onClose={()=>setEditing(false)} initial={note} busy={update.isPending} onSubmit={value=>{void save(value);}}/>}
 </main>;
}
