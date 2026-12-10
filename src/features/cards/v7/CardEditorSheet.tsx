import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {projectPickerLabels} from '../../../lib/projectPickerLabels';
import {isFlagOn} from '../../../flags';
import {useLayoutEffect,useMemo,useRef,useState,type ComponentType} from 'react';
import {ChevronRight} from 'lucide-react';
import {useProject,useProjects,useSettings} from '../../../data/hooks';
import type {CardDetail,NoteKind,NoteType} from '../../../data/types';
import {Button,Picker,Sheet} from '../../../ui/v7/components';
import type {SheetProps} from '../../../ui/v7/Sheet';
import {MathText} from '../../../ui/MathText';
import {cardTypeText,noteKindText} from '../../../lib/labels';
import {useMinWidth} from '../../../app/v7/useMinWidth';
import type {EditorValue} from '../Editor';
import {capturedCardProblem} from '../../capture/webDraft';
import {editorKeys,insertAt} from './editorModel';
import './cards.css';

const types:NoteType[]=['basic','cloze','reverse'];
const kinds:NoteKind[]=['definition','theorem','why','example','counterexample','proof','other'];
function markMathsKeyOverflow(row: HTMLElement) {
 row.parentElement?.toggleAttribute('data-more-keys',row.scrollWidth-row.clientWidth-row.scrollLeft>1);
}

function CheckpointPicker({slug,value,onChange}:{slug:string;value:string;onChange:(code:string)=>void}){
 const project=useProject(slug);
 const rows=(project.data?.checkpoints??[]).filter(cp=>cp.ui!=='proposed');
 const label=(code:string)=>{const cp=rows.find(row=>row.code===code);return cp?cp.code+' · '+cp.title:'No checkpoint';};
 return <Picker label="Checkpoint" optional value={label(value)} options={['No checkpoint',...rows.map(cp=>cp.code+' · '+cp.title)]}
  disabled={!slug||project.isPending} disabledReason={!slug?'Choose a path first':undefined}
  onChange={choice=>onChange(rows.find(cp=>cp.code+' · '+cp.title===choice)?.code??'')}/>;
}

/** The full-height editor keeps a live preview beside the fields on desktop and below them on phones. */
export function CardEditorSheet({open,onClose,initial,draft,busy,onSubmit,submitLabel,submitError,lockPath=false,frame:Frame=Sheet}:{frame?:ComponentType<SheetProps>;open:boolean;onClose:()=>void;initial?:CardDetail['note'];draft?:{front:string;back:string;projectSlug?:string;notice?:string};submitError?:string;busy:boolean;onSubmit:(value:EditorValue)=>void;
 /** The Inbox edits a proposal before approving it: "Save and approve", with the path fixed. */
 submitLabel?:string;lockPath?:boolean}){
 const uiBeta=useSurfaceBeta();
 const projects=useProjects(),settings=useSettings(),wide=useMinWidth(700);
 const [snapshot]=useState(()=>({noteNo:initial?.noteNo,noteId:initial?.noteId,expectedVersion:initial?.version})),[operationId]=useState(()=>crypto.randomUUID());
 const [tags]=useState(initial?.tags??[]);
 const [front,setFront]=useState(initial?.front??draft?.front??''),[back,setBack]=useState(initial?.back??draft?.back??'');
 const [type,setType]=useState<NoteType>(initial?.type??'basic'),[kind,setKind]=useState<NoteKind>(initial?.kind??'other');
 const [slug,setSlug]=useState(initial?.projectSlug??draft?.projectSlug??''),[checkpoint,setCheckpoint]=useState(initial?.checkpointCode??'');
 const [error,setError]=useState('');
 const target=useRef<'front'|'back'>('front'),frontRef=useRef<HTMLTextAreaElement>(null),backRef=useRef<HTMLTextAreaElement>(null);
 const paths=useMemo(()=>(projects.data??[]).filter(row=>!row.system&&row.status!=='archived'),[projects.data]);
 const pathLabels=useMemo(()=>projectPickerLabels(paths,'slug','Choose a path'),[paths]);
 const keys=useMemo(()=>editorKeys(settings.data?.macros??''),[settings.data?.macros]);
 const keyRow=useRef<HTMLDivElement>(null),scrollCue=uiBeta;
 useLayoutEffect(()=>{
  const row=keyRow.current;
  if(!scrollCue||!row)return;
  const measure=()=>markMathsKeyOverflow(row);
  measure();
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null;
  observer?.observe(row);
  row.addEventListener('scroll',measure,{passive:true});
  return ()=>{observer?.disconnect();row.removeEventListener('scroll',measure);};
 },[keys,scrollCue,wide]);
 const dirty=front!==(initial?.front??draft?.front??'')||back!==(initial?.back??draft?.back??'')||
  type!==(initial?.type??'basic')||kind!==(initial?.kind??'other')||slug!==(initial?.projectSlug??draft?.projectSlug??'')||
  checkpoint!==(initial?.checkpointCode??'');
 const creating=!initial&&!lockPath,pathTitle=paths.find(row=>row.slug===slug)?.title??'';
 function key(text:string){
  const field=target.current==='front'?frontRef.current:backRef.current;
  const value=target.current==='front'?front:back,set=target.current==='front'?setFront:setBack;
  const at=field?.selectionStart??value.length,end=field?.selectionEnd??at;
  const next=insertAt(value,at,end,text);set(next.value);
  requestAnimationFrame(()=>{field?.focus();field?.setSelectionRange(next.caret,next.caret);});
 }
 const problem=draft?.notice!==undefined?capturedCardProblem(front,back):'';
 function submit(){
  if(problem)return;
  if(!front.trim()||!back.trim()){setError('Write both a front and a back.');return;}
  if(creating&&!slug){setError('Choose a path for this card.');return;}
  setError('');
  onSubmit({front:front.trim(),back:back.trim(),type,kind,projectSlug:slug,checkpointCode:checkpoint||undefined,tags,...snapshot,operationId});
 }
 const write=<div className="v7-editor-write">
  <label className="v7-field-group"><span>Front</span><textarea ref={frontRef} className="v7-field v7-editor-text" rows={3} value={front} onFocus={()=>{target.current='front';}} onChange={event=>setFront(event.target.value)} placeholder="The question, definition or statement"/></label>
  <label className="v7-field-group"><span>Back</span><textarea ref={backRef} className="v7-field v7-editor-text" rows={4} value={back} onFocus={()=>{target.current='back';}} onChange={event=>setBack(event.target.value)} placeholder="The answer, in your own words"/></label>
  <div className="v7-editor-key-edge"><div ref={keyRow} className="v7-editor-keys" role="toolbar" aria-label="Maths keys">{keys.map(item=><button key={item.label} type="button" className="v7-editor-key" aria-label={'Insert '+item.name}
   onPointerDown={event=>event.preventDefault()} onClick={()=>key(item.insert)}>{item.label}</button>)}</div>
   {scrollCue&&<span className="v7-editor-key-cue" aria-hidden="true"><ChevronRight/></span>}
  </div>
 </div>;
 const preview=(front.trim()||back.trim())?<section className="v7-editor-preview" aria-label={isFlagOn('v8Look')?'Rendered card':'Live preview'}>
  {front.trim()&&<div className="v7-editor-front"><MathText source={front}/></div>}
  {front.trim()&&back.trim()&&<hr/>}
  {back.trim()&&<div className="v7-editor-back"><MathText source={back}/></div>}
 </section>:null;
 return <Frame open={open} onClose={onClose} dirty={dirty} full title={lockPath?'Edit proposed card':creating?'New card':'Edit card'}
  footer={<Button variant="primary" loading={busy} disabled={!!problem} onClick={submit}>{submitLabel??(creating?'Create card':'Save changes')}</Button>}>
  <div className="v7-editor">
   {draft?.notice&&<p role="status">{draft.notice}</p>}
   {wide?<div className="v7-editor-split">{write}{preview}</div>:<>{write}{preview}</>}
   <div className="v7-editor-pickers">
    {creating?<Picker label="Path" value={slug} options={[...pathLabels.keys()]} optionLabel={value=>pathLabels.get(value)??'Choose a path'}
     onChange={value=>{setSlug(value);setCheckpoint('');}}/>
     :<p className="v7-meta">{'Path · '+(pathTitle||initial?.projectSlug)}</p>}
    {creating&&slug&&<CheckpointPicker key={slug} slug={slug} value={checkpoint} onChange={setCheckpoint}/>}
    <Picker label="Type" value={cardTypeText(type)} options={types.map(cardTypeText)} onChange={label=>setType(types.find(item=>cardTypeText(item)===label)??'basic')}/>
    <Picker label="Kind" value={noteKindText(kind)} options={kinds.map(noteKindText)} onChange={label=>setKind(kinds.find(item=>noteKindText(item)===label)??'other')}/>
   </div>
   {(problem||error||submitError)&&<p role="alert" className="v7-error">{problem||error||submitError}</p>}
  </div>
 </Frame>;
}
