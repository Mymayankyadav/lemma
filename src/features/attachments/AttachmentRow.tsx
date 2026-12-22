import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {ArrowDown,ArrowUp,CheckCircle,Paperclip,X} from 'lucide-react';
import {Button,IconButton} from '../../ui/v7/Controls';
import {Sheet} from '../../ui/v7/Sheet';
import {useOnline} from '../../ui/v7/savedCopy';
import {isFlagOn} from '../../flags';
import {getMode} from '../../data/mode';
import {isNative} from '../../platform/native';
import {useMoneyLocked} from '../money/appLock';
import {holdMoneyShare,holdSharedSources} from '../../platform/share';
import {getIntake,mountIntake,rememberIntake,shareWaiting,webInputs,image,propose,fileLimit,unknownType,type Destination,type Intake,type Item} from '../../data/attachments/intake';
import './attachments.css';

export type DestinationHandler = (draft: Intake, acceptedRefs: readonly string[], revision: number) => Promise<void>;
const destinations = new Map<Destination,DestinationHandler>();
/** Feature owners supply the review path. Selection never gives the recipient write access. */
export function registerFileDestination(destination: Destination, handler: DestinationHandler) {
  if (destinations.has(destination)) throw Error('Destination already registered');
  destinations.set(destination,handler);
  return ()=>{if (destinations.get(destination) === handler) destinations.delete(destination);};
}

const labels: Record<Destination, [string,string]> = {
  newPath:['New path','Review the sources before creating a path.'],
  workflowInput:['Use in Workflows','Choose the task and review access.'],
  receipt:['Review a receipt','Check the details in Money.'],
  payment:['Review a payment','Check the amount and account.'],
  balance:['Check a balance','Compare with the recorded balance.'],
  bankImport:['Bank statement','Review statement entries.'],
  investmentImport:['Investment statement','Check the holdings before importing.'],
  capture:['Save with a note','Edit a note before saving.'],
  localTab:['Open a local tab','Read the file on this device.'],
};
const shortName = (name:string) => name.length > 38 ? name.slice(0,19)+'…'+name.slice(-15) : name;
const fileSize = (bytes:number) => bytes < 1024*1024 ? Math.ceil(bytes/1024)+' KB' : (bytes/1024/1024).toFixed(1)+' MB';
function describe(item: Item) {
  return (item.declaredType.split('/').pop() || item.displayName.split('.').pop() || 'File') + ' · ' + fileSize(item.size);
}

export function useIntake(enabled: boolean, draftId?: string, limit = fileLimit) {
  // Keeps the Money lock watched, so an open selection hears it engage.
  useMoneyLocked();
  const [draft, setDraft] = useState(()=>getIntake(draftId));
  const state = useSyncExternalStore(draft.subscribe,draft.get,draft.get);
  useEffect(()=>{
    if (!enabled) return;
    if (!draft.current()) {setDraft(getIntake());return;}
    rememberIntake(draft);
  },[draft,state,enabled]);
  useEffect(()=>{
    if (!enabled) return;
    // A draft that Quick capture let grow keeps that limit in the Search it came from.
    draft.limit=Math.max(draft.limit,limit);
    return mountIntake(draft);
  },[draft,enabled,limit]);
  return {draft,state,setDraft};
}

function CapturePhoto({draft,fileRef}:{draft:Intake;fileRef:string}) {
  const [src,setSrc] = useState<string>();
  useEffect(()=>{
    const url = draft.createPhotoPreview(fileRef);
    if (!url) return;
    setSrc(url);
    return ()=>URL.revokeObjectURL(url);
  },[draft,fileRef]);
  return src ? <img className="attachment-photo" src={src} alt=""/> : null;
}

export function AttachmentRow({draft,disabled=false,onNavigate,onCapture,locked=false,quickCapture=false}:{
  draft:Intake; disabled?:boolean; onNavigate?:(to:string)=>void; onCapture?:()=>void; locked?:boolean; quickCapture?:boolean;
}) {
  const state = useSyncExternalStore(draft.subscribe,draft.get,draft.get);
  const {items,revision} = state;
  const [open,setOpen] = useState(()=>shareWaiting() && !!items.length);
  const [collapsed,setCollapsed] = useState(false);
  const [busy,setBusy] = useState(false), dispatching = useRef(false);
  const [message,setMessage] = useState('');
  const [selected,setSelected] = useState<Destination>();
  const input = useRef<HTMLInputElement>(null), replacing = useRef<string|undefined>(undefined);
  const online = useOnline();
  const refused = quickCapture ? propose(items,'capture').rejected : [];
  const chipReason = (item:Item) => item.reason ?? (quickCapture ? refused.find(entry=>entry.item===item)?.reason : unknownType(item));
  const lock = useRef(locked);
  lock.current = locked;
  useEffect(()=>{if (locked && open) setSelected(undefined);},[locked,open]);
  useEffect(()=>{
    const paste = (event:ClipboardEvent)=>{
      if (event.defaultPrevented || disabled || busy || !event.clipboardData?.files.length) return;
      // Ignore a paste in another sheet, including a busy nested editor.
      if (event.target instanceof Element && event.target.closest('dialog') !== input.current?.closest('dialog')) return;
      event.preventDefault();
      draft.add(webInputs([...event.clipboardData.files],'paste'));
    };
    document.addEventListener('paste',paste);
    return ()=>document.removeEventListener('paste',paste);
  },[draft,disabled,busy]);
  useEffect(()=>{if (!items.length) setOpen(false);else if (shareWaiting() && !state.incoming) setOpen(true);setMessage('');setSelected(undefined);},[revision,items.length]);
  function pick(ref?:string) {
    replacing.current=ref;
    if (!isNative() || getMode()==='demo') {input.current?.click();return;}
    void import('../../data/attachments/android').then(({pickNative})=>pickNative(draft,ref)).catch(()=>setMessage('Pick again'));
  }
  const choices:Destination[] = [];
  if (onNavigate || destinations.has('newPath')) choices.push('newPath');
  if (isFlagOn('money') && !locked && onNavigate) {
    choices.push('payment','balance','receipt','bankImport');
    if (isFlagOn('moneyInvest')) choices.push('investmentImport');
  }
  if (onCapture) choices.push('capture');
  if (destinations.has('workflowInput') && isFlagOn('workflows')) choices.push('workflowInput');
  if (destinations.has('localTab')) choices.push('localTab');
  const valid = choices.filter(choice=>propose(items,choice).acceptedRefs.length);
  const suggested = items.some(item=>image(item) && !item.reason) ? undefined : valid[0];
  const preview = propose(items,selected ?? suggested ?? valid[0] ?? 'capture');
  async function choose(destination:Destination) {
    if (disabled || dispatching.current || !draft.current() || !valid.includes(destination)) return;
    const proposal = propose(items,destination);
    setSelected(destination);
    if (proposal.rejected.length && selected !== destination) return;
    dispatching.current = true;
    setBusy(true);setMessage('');
    try {
      const handler = destinations.get(destination);
      if (handler) await handler(draft,proposal.acceptedRefs,revision);
      else if (destination === 'capture') onCapture?.();
      else {
        const files = await draft.resolve(destination,revision,proposal.acceptedRefs);
        if (!draft.current() || draft.get().revision !== revision) return;
        if (destination === 'newPath') {holdSharedSources(files);onNavigate?.('/projects/new');}
        else if (isFlagOn('money') && !lock.current) {holdMoneyShare(files);onNavigate?.('/money/share');}
      }
      setOpen(false);
    } catch {setMessage('Could not read the file — pick again');}
    finally {dispatching.current=false;setBusy(false);}
  }
  const showPhotos = quickCapture && !open && !locked;
  const chips = <ul className="attachment-chips" aria-label={showPhotos?'Attached':'Attached files'}>
    {items.map((item,index)=><li key={item.ref}>
      {showPhotos && !item.reason && <CapturePhoto draft={draft} fileRef={item.ref}/>}
      <span title={item.displayName}><span>{shortName(item.displayName)}</span>
        <small>{describe(item)}</small>{chipReason(item) && <span role="status">{chipReason(item)}</span>}</span>
      <div>
        {index>0&&<IconButton label={'Move '+item.displayName+' up'} disabled={disabled||busy} onClick={()=>draft.move(item.ref,-1)}><ArrowUp/></IconButton>}
        {index<items.length-1&&<IconButton label={'Move '+item.displayName+' down'} disabled={disabled||busy} onClick={()=>draft.move(item.ref,1)}><ArrowDown/></IconButton>}
        <Button variant="ghost" disabled={disabled||busy} onClick={()=>pick(item.ref)}>{item.reason?'Pick again':'Change file'}</Button>
        <IconButton label={'Remove '+item.displayName} disabled={disabled||busy} onClick={()=>draft.remove(item.ref)}><X/></IconButton>
      </div>
    </li>)}
  </ul>;
  function row(destination: Destination) {
    const count = propose(items,destination).acceptedRefs.length;
    const offline = !online && (destination==='newPath'||destination==='workflowInput');
    return <div key={destination}>
      <Button disabled={busy||disabled||offline} variant={suggested===destination?'primary':'secondary'} onClick={()=>void choose(destination)}>
        {labels[destination][0]}{count<items.length?' · '+count+' of '+items.length:''}
      </Button>
      <p>{offline?'This needs a connection.':labels[destination][1]}</p>
    </div>;
  }
  return <div className="attachment-row">
    <input hidden multiple ref={input} type="file" aria-label="Choose attachments" onChange={event=>{
      const files=[...(event.currentTarget.files??[])];event.currentTarget.value='';
      draft.add(webInputs(files),replacing.current);
    }}/>
    <div className="attachment-actions">
      <Button variant="ghost" disabled={busy||disabled} onClick={()=>pick()}><Paperclip aria-hidden="true"/>Attach files</Button>
      {!!items.length&&<Button variant="ghost" aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>{items.length} files</Button>}
      {!!items.length&&<Button disabled={disabled||busy} onClick={()=>setOpen(true)}>Use files in…</Button>}
    </div>
    {state.incoming && <div><Button onClick={()=>{draft.acceptIncoming(false);setOpen(true);}}>Add to this draft</Button>
      <Button onClick={()=>{draft.acceptIncoming(true);setOpen(true);}}>Start a new one</Button></div>}
    <span role="status" className="v7-sr-only">{items.length?items.length+' files ready':''}</span>
    {state.notice&&<p role="status">{state.notice}</p>}
    {!collapsed&&!!items.length&&!open&&chips}
    {message&&!open&&<p role="alert">{message}</p>}
    {open&&<Sheet open title="Use files in…" onClose={()=>setOpen(false)}>
      <div className="attachment-row">
        {chips}
        {suggested&&<><h3>Suggested</h3>{row(suggested)}</>}
        {valid.some(d=>d!==suggested)&&<><h3>Other destinations</h3>{valid.filter(d=>d!==suggested).map(row)}</>}
        {!!preview.rejected.length&&<><h3>Not used here</h3>
          {preview.rejected.map(({item,reason})=><p key={item.ref}>{shortName(item.displayName)} · {reason}</p>)}
          {!!selected&&<p>Choose the destination again to use the matching files.</p>}</>}
        {message&&<p role="alert">{message}</p>}
        <p className="attachment-fact"><CheckCircle aria-hidden="true"/>These files are still on this device.</p>
        <div className="attachment-actions"><Button onClick={()=>setOpen(false)}>Back</Button>
          <Button disabled={busy} onClick={()=>pick()}>Change selection</Button></div>
      </div>
    </Sheet>}
  </div>;
}
