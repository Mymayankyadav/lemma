import {useEffect,useRef,useState} from 'react';
import {Check,ChevronLeft,ChevronRight,Download,PenLine} from 'lucide-react';
import type {Source,SourceTranscriptionStat,TranscribedSourcePage} from '../../data/types';
import {getApi} from '../../data';
import {getMode} from '../../data/mode';
import {useSourcePage,useSourcePdfUrl,useUpdateSourcePage} from '../../data/hooks';
import {MathText} from '../../ui/MathText';
import {MathPreview} from '../../ui/MathPreview';
import {useToast} from '../../ui/Toast';
import {Button} from '../../ui/v7/components';
import {useOnline} from '../../ui/v7/savedCopy';
import {Banner,Skeleton,useUndo} from '../../ui/v8';
import {V8SourceReader} from './V8SourceReader';
import {demoStudyRecordId,hasPendingSourcePdf,isDemoTranscriptionPlaceholder,withoutDemoTranscription} from './sourcePreparation';
import './sources-surfaces.css';
import {sourceMarkdown,sourceTex} from './transcriptionExport';

export function SourceTranscriptionView({source,stat,initiallyOpen=false,showCoverage=true,v7=false,onDirtyChange,v8}:{
 source:Source;stat:SourceTranscriptionStat|undefined;initiallyOpen?:boolean;showCoverage?:boolean;v7?:boolean;
 onDirtyChange?:(dirty:boolean)=>void;
 v8?:{onManage:()=>void};
}){
 const Control=v7?Button:'button';
 const [open,setOpen]=useState(initiallyOpen),[page,setPage]=useState(1);
 const [scanPageCount,setScanPageCount]=useState(0);
 const [editing,setEditing]=useState(false),[draft,setDraft]=useState(''),[editBase,setEditBase]=useState('');
 const [acknowledged,setAcknowledged]=useState(false);
 const receipt=useRef<(()=>boolean)|undefined>(undefined);
 const dismissReceipt=()=>{receipt.current?.();receipt.current=undefined;};
 const editSession=useRef(0),editRevision=useRef(0);
 const pageKey=source.id+':'+page,pageRef=useRef(pageKey);
 pageRef.current=pageKey;
 const [exporting,setExporting]=useState(false);
 const notify=useToast(),edit=useUpdateSourcePage(),undo=useUndo();
 const demo=!!v8&&getMode()==='demo';
 const offline=!useOnline()&&!demo;
 const availablePageCount=Math.max(source.pageCount??0,scanPageCount);
 const count=Math.max(1,availablePageCount);
 const current=useSourcePage(open?source.id:'',page);
 const pdf=useSourcePdfUrl(open?source.id:'');
 const hasDemoStudyRecord=demo&&source.id===demoStudyRecordId;
 const studyRecord=useSourcePage(hasDemoStudyRecord?source.id:'',1);
 const transcribed=current.data?.transcribedBy;
 const storedBody=current.data?.body??'';
 const body=demo&&isDemoTranscriptionPlaceholder(source.id,page,storedBody)?'':storedBody;
 const conflict=editing&&storedBody!==editBase&&draft!==storedBody;
 useEffect(()=>{
  setEditing(false);setAcknowledged(false);
  return ()=>{editSession.current++;dismissReceipt();};
 },[source.id,page]);
 useEffect(()=>{onDirtyChange?.(editing&&(edit.isPending||draft!==storedBody))},[draft,edit.isPending,editing,onDirtyChange,storedBody]);
 const beginEdit=()=>{
  editSession.current++;dismissReceipt();setAcknowledged(false);
  setDraft(storedBody);setEditBase(storedBody);setEditing(true);
 };
 const updateDraft=(text:string)=>{
  editRevision.current++;dismissReceipt();setAcknowledged(false);setDraft(text);
 };
 const go=(next:number)=>{
  const target=Math.min(count,Math.max(1,next));
  if(target===page)return;
  setPage(target);setEditing(false);
 };
 const save=async(patch:{body?:string;confidence?:'high'|'check'})=>{
  if(edit.isPending)return;
  const saveFor=pageKey,session=editSession.current,revision=editRevision.current;
  const currentSession=()=>pageRef.current===saveFor&&editSession.current===session;
  const apply=async(expected?:Pick<TranscribedSourcePage,'version'>)=>{
   const saved=await edit.mutateAsync({sourceId:source.id,page,patch,expected});
   if(currentSession()&&patch.body!==undefined){
    setEditBase(saved?.body??patch.body);
    if(editRevision.current===revision){setEditing(false);setAcknowledged(false);}
   }
   return saved;
  };
  if(v8){
   const before=current.data;
   if(!before||conflict||offline||(patch.body!==undefined&&!acknowledged))return;
   let saved:TranscribedSourcePage;
   undo({
    message:patch.body===undefined?'Page checked':'Page saved',withinModal:true,
    onShow:dismiss=>{receipt.current=dismiss;},
    apply:async()=>{saved=await apply({version:before.version});},
    revert:async()=>{
     await edit.mutateAsync({sourceId:source.id,page,
      patch:{...(patch.body===undefined?{}:{body:before.body}),confidence:before.confidence},
      expected:{version:saved.version}});
    },
    secondaryAction:{label:'Open in Study',onClick:()=>{
     if(currentSession()&&editRevision.current===revision)window.location.hash='/review';
    }},
    onError:error=>notify(error instanceof Error?error.message:'Could not save this page',{tone:'danger'}),
   });
   return;
  }
  try{
   await apply();
   notify('Page saved · Undo available in History',{tone:'success'});
  }catch(error){
   notify(error instanceof Error?error.message:'Could not save this page',{tone:'danger'});
  }
 };
 const exportPages=async(format:'tex'|'md')=>{
  if(exporting)return;
  setExporting(true);
  try{
   const allPages=await getApi().getTranscribedPagesForExport(source.id);
   const pages=demo?allPages.filter(item=>!isDemoTranscriptionPlaceholder(source.id,item.page,item.body)):allPages;
   if(!pages.length){notify('No transcribed pages to export',{tone:'danger'});return}
   const content=format==='tex'?sourceTex(source.title,pages):sourceMarkdown(source.title,pages);
   const filename=(source.title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'transcription')+'.'+format;
   const blob=new Blob([content],{type:format==='tex'?'application/x-tex':'text/markdown'});
   const url=URL.createObjectURL(blob);
   try{
    const a=document.createElement('a');a.href=url;a.download=filename;
    document.body.appendChild(a);a.click();a.remove();
   }finally{URL.revokeObjectURL(url)}
  }catch(error){notify(error instanceof Error?error.message:'Could not export transcription',{tone:'danger'})}
  finally{setExporting(false)}
 };
 const tellTutor=async()=>{
  const instruction="Transcribe my scanned notes '"+source.title+"' pages 1–10 into Lemma";
  try{await navigator.clipboard.writeText(instruction);notify('Transcription prompt copied',{tone:'success'})}
  catch{notify('Clipboard unavailable. Select and copy the transcription prompt.',{tone:'danger'})}
 };
 const hasPages=(source.pageCount??0)>0;
 const label=stat?.transcribed??0;
 const origin=source.origin==='claude'?'Claude':source.origin==='chatgpt'?'ChatGPT':null;
 const showProgress=showCoverage&&(label>0||!source.hasText);
 const needsCheck=showCoverage?stat?.needsCheck??0:0;
 const canCheck=!!(body&&transcribed)&&current.data?.confidence==='check';
 const pageContent=editing?<div className="flex flex-col gap-2">
     <textarea aria-label="Edit page transcription" maxLength={8000} rows={10} value={draft}
      onChange={e=>updateDraft(e.target.value)} className="w-full rounded-ctl border source-control p-2 source-text-primary"/>
     <MathPreview source={draft} className="min-w-0 max-w-full overflow-x-auto"/>
     {conflict&&<div className="flex flex-wrap items-center gap-2">
      <p role="status" className="source-text-secondary">The saved transcription changed while you were editing. Choose which text to keep.</p>
      <Control type="button" disabled={edit.isPending} onClick={()=>{updateDraft(storedBody);setEditBase(storedBody)}}>Use saved text</Control>
      <Control type="button" disabled={edit.isPending} onClick={()=>setEditBase(storedBody)}>Keep my edits</Control>
     </div>}
     {v8&&<>
      <label className="flex items-center gap-2 source-text-primary">
       <input type="checkbox" checked={acknowledged} onChange={event=>setAcknowledged(event.currentTarget.checked)}/>
       I checked this text against the source.
      </label>
      {!acknowledged&&<p className="source-text-secondary">Tick the box to save.</p>}
     </>}
     <div className="flex flex-wrap gap-3">
      <Control type="button" disabled={conflict||edit.isPending||!!v8&&(offline||!acknowledged||!current.data)} onClick={()=>void save(v8?{body:draft,confidence:'high'}:{body:draft})}
       className="px-2 source-accent">Save page</Control>
      <Control type="button" disabled={edit.isPending} onClick={()=>setEditing(false)} className="px-2 source-text-secondary">Cancel</Control>
     </div>
    </div>:current.isLoading?(v8?<Skeleton rows={3} label="Loading page"/>:<p>Loading page…</p>)
   :current.isError?<p role="alert">Could not load page. <Control type="button" className="px-2 source-text-secondary" onClick={()=>void current.refetch()}>Retry</Control></p>
   :!body?<p className="source-text-secondary">{v8&&offline?'Reconnect to load this page.':'This page has not been transcribed yet.'}</p>
   :<div className={v8?'v8-source-page-text':'max-h-96 overflow-auto rounded-s source-card p-3'}><MathText source={body}/></div>;
 const editActions=body&&transcribed&&!editing&&<div className="mt-2 flex flex-wrap gap-3">
  <Control type="button" onClick={beginEdit} disabled={!!v8&&(edit.isPending||offline)}
   className="flex items-center gap-1 px-2 source-text-secondary"><PenLine size={15} aria-hidden="true"/>Edit page</Control>
  {canCheck&&<Control type="button" disabled={edit.isPending||!!v8&&offline}
   onClick={()=>void save({confidence:'high'})}
   className="flex items-center gap-1 px-2 source-text-secondary"><Check size={15} aria-hidden="true"/>Mark checked</Control>}
 </div>;
 if(v8){
  const checked=!!(body&&transcribed&&current.data?.confidence==='high');
  const prepared=withoutDemoTranscription(stat,studyRecord.data)?.transcribed??0;
  const preparationPending=hasDemoStudyRecord&&studyRecord.isPending;
  const total=hasPendingSourcePdf(source)&&!scanPageCount?null:availablePageCount||null;
  const pageLabel=total?`Page ${page} of ${total}`:`Page ${page}`;
  const preparedLabel=`${prepared}${total?` of ${total}`:''} ${(total??prepared)===1?'page':'pages'}`;
  return <V8SourceReader source={source} page={page} count={count} total={total} pdfUrl={pdf.data} editing={editing} navigatingDisabled={editing||edit.isPending}
   onPage={go} onScanPageCount={setScanPageCount} onManage={editing?undefined:v8.onManage} record={<>
    <div><dt>Prepared</dt><dd>{preparationPending?'Loading':preparedLabel}</dd></div>
    <div><dt>Page status</dt><dd>{current.isPending?'Loading':current.isError?'Unavailable':canCheck?'Needs checking':checked?'Checked':body?'Text available':'Awaiting transcription'}</dd></div>
   </>}>
   {offline&&<Banner kind="offline" detail="You can read pages already saved on this device."/>}
   <p className="v8-source-page-label">{pageLabel}{canCheck?' · Needs checking':checked?' · Checked':''}</p>
   {pageContent}
   {editActions}
   {!preparationPending&&prepared>0&&!editing&&<div className="v8-source-downloads">
    <Control type="button" disabled={exporting||offline} onClick={()=>void exportPages('md')}
     className="flex items-center gap-1 px-2 source-text-secondary"><Download size={15} aria-hidden="true"/>Download as .md</Control>
    <Control type="button" disabled={exporting||offline} onClick={()=>void exportPages('tex')}
     className="flex items-center gap-1 px-2 source-text-secondary"><Download size={15} aria-hidden="true"/>Download as .tex</Control>
   </div>}
  </V8SourceReader>;
 }
 return <div className="flex flex-col gap-2 text-label" data-source-transcription="" data-source-surface={v7?'reader':undefined}>
  {(origin||showProgress||needsCheck>0)&&<div className="flex flex-wrap items-center gap-2 source-text-secondary">
   {origin&&<span data-source-origin className="source-text-secondary">Transcribed by {origin}</span>}
   {showProgress&&<span aria-label="Transcription progress">{label} of {source.pageCount??0} pages transcribed</span>}
   {needsCheck>0&&<span aria-label={needsCheck+' pages need checking'} className="inline-flex items-center gap-1">
    <span className="size-2 rounded-full source-check-dot" aria-hidden="true"/>{needsCheck} to check
   </span>}
  </div>}
  <div className="flex flex-wrap items-center gap-3">
   {hasPages&&<Control type="button" data-source-view-pages className="px-2 source-text-secondary" aria-expanded={open}
     onClick={()=>setOpen(v=>!v)}>{open?'Hide transcription':'View pages'}</Control>}
   {label>0&&<Control type="button" disabled={exporting} onClick={()=>void exportPages('md')}
     className="flex items-center gap-1 px-2 source-text-secondary"><Download size={15}/>Download as .md</Control>}
   {label>0&&<Control type="button" disabled={exporting} onClick={()=>void exportPages('tex')}
     className="flex items-center gap-1 px-2 source-text-secondary"><Download size={15}/>Download as .tex</Control>}
   {!source.hasText&&<Control type="button" onClick={()=>void tellTutor()}
     className="px-2 source-text-secondary">Tell your tutor</Control>}
  </div>
  {open&&<section role="region" aria-label={'Page transcription for '+source.title} className="flex min-w-0 flex-col gap-3 rounded-ctl border source-reader p-3">
   <div className="flex items-center justify-between gap-2">
    <Control type="button" aria-label="Previous PDF page" disabled={page<=1}
     onClick={()=>go(page-1)} className="flex size-11 items-center justify-center disabled:opacity-35"><ChevronLeft/></Control>
    <label className="flex items-center gap-2">Page
     <input type="number" aria-label="PDF page number" min={1} max={count} value={page}
      onChange={event=>{const n=Number(event.target.value);if(Number.isSafeInteger(n))go(n)}}
      className="h-11 w-16 rounded-ctl border source-control px-2 source-text-primary"/>
     <span>of {count}</span>
    </label>
    <Control type="button" aria-label="Next PDF page" disabled={page>=count}
     onClick={()=>go(page+1)} className="flex size-11 items-center justify-center disabled:opacity-35"><ChevronRight/></Control>
   </div>
   <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
    {pdf.data&&<div className="min-w-0">
     <p className="mb-2 font-semibold source-text-secondary">Original PDF</p>
     <iframe title={'Original PDF page '+page} src={pdf.data+'#page='+page} loading="lazy"
      className="h-72 w-full rounded-s border source-control"/>
    </div>}
    <div className="min-w-0">
     <p className="mb-2 flex flex-wrap items-center gap-2 font-semibold source-text-secondary">
      Transcription {current.data?.confidence==='check'&&
       <span className="inline-flex items-center gap-1 source-warning"><span className="size-2 rounded-full source-check-dot"/>Check</span>}
     </p>
     {pageContent}
     {editActions}
    </div>
   </div>
  </section>}
 </div>;
}
