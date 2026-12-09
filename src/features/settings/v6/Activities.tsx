import {Button,Picker} from '../../../ui/v7/components';
import '../section-controls.css';
// N77: v6 activity presets; all writes remain in the N55 mode-aware PresetApi.
// No raw table DML, owner fields, or settings mutations.
import {useEffect,useRef,useState,useSyncExternalStore,type FormEvent} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {useSearchParams} from 'react-router';
import {authGeneration,onAccountChange} from '../../../data/authBoundary';
import {getMode} from '../../../data/mode';
import {getPresetApi} from '../../../data/presets';
import type {NewPreset,PresetMode,PresetRecord} from '../../../data/presets/contract';
import {isFlagOn} from '../../../flags';
import {Skeleton,useSnackbar,useUndo} from '../../../ui/v8';
import {SettingLink,SettingSelect,SettingStepper,SettingText,SettingsGroup} from '../v8/SettingControls';
import {restoreChangedSettings,settingsValuesEqual,SettingsSaveError,useSettingsAutoSave} from '../v8/useSettingsAutoSave';
import {captureSettingsOwner,isSettingsOwnerCurrent,type SettingsOwnerScope} from '../v8/settingsOwnerWrite';
import {cacheStudyRecord,changedStudyFields,settingsPresetWrites} from '../v8/studySettingsWrites';

type Draft={
 label:string;mode:PresetMode;focusMinutes:string;breakMinutes:string;
 longBreakMinutes:string;cycles:string;
};
const presetModes={pomodoro:'Pomodoro',flowtime:'Flowtime',open:'Open'};
const defaults:Draft={
 label:'',mode:'pomodoro',focusMinutes:'25',breakMinutes:'5',
 longBreakMinutes:'15',cycles:'4',
};
const field='min-h-11 w-full rounded-ctl border settings-section-field px-3 py-2 text-body settings-section-text';
const action='min-h-11 rounded-ctl border settings-section-button px-3 py-2 text-label font-semibold disabled:opacity-50';
const initial=(row?:PresetRecord):Draft=>row?{
 label:row.label,mode:row.mode,focusMinutes:String(row.focusMinutes),
 breakMinutes:String(row.breakMinutes),longBreakMinutes:String(row.longBreakMinutes),
 cycles:String(row.cycles),
}:{...defaults};
function asInput(draft:Draft):NewPreset{
 const number=(text:string,min:number,max:number,label:string):number=>{
  if(!/^[0-9]+$/.test(text.trim()))throw Error(label+' must be a whole number');
  const n=Number(text);
  if(!Number.isSafeInteger(n)||n<min||n>max)
   throw Error(label+' must be '+min+'–'+max);
  return n;
 };
 const label=draft.label.trim();
 if(!label||label.length>120)throw Error('Activity name must be 1–120 characters');
 return {label,mode:draft.mode,
  focusMinutes:number(draft.focusMinutes,1,480,'Focus minutes'),
  breakMinutes:number(draft.breakMinutes,1,180,'Break minutes'),
  longBreakMinutes:number(draft.longBreakMinutes,1,240,'Long break minutes'),
  cycles:number(draft.cycles,1,24,'Cycles'),
 };
}
export const activityPresetInput=asInput;
const compareActivityPresets=(a:PresetRecord,b:PresetRecord)=>a.position-b.position||
 a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id);

/** Load all bounded owner-RLS pages; never present a partial set as complete. */
export async function loadActivityPresets():Promise<PresetRecord[]>{
 const api=getPresetApi();
 const rows:PresetRecord[]=[];
 const seen=new Set<string>();
 let cursor:string|null=null;
 for(let page=0;page<500;page++){
  const result=await api.listPresets({archived:'all',limit:50,cursor});
  if(!Array.isArray(result.items)||result.items.length>50)
   throw Error('Invalid activity preset page');
  rows.push(...result.items);
  if(result.nextCursor===null){
   if(rows.length!==result.total)throw Error('Incomplete activity preset list');
   return rows.sort(compareActivityPresets);
  }
  if(seen.has(result.nextCursor)||!result.nextCursor)
   throw Error('Repeated activity preset cursor');
  seen.add(result.nextCursor);
  cursor=result.nextCursor;
 }
 throw Error('Activity preset paging limit exceeded');
}
export function activityPresetsQuery(generation=authGeneration()){
 return {queryKey:['settings-activity-presets',getMode(),generation] as const,queryFn:loadActivityPresets};
}

export default function Activities({v7=false}:{v7?:boolean}={}){
 return v7&&isFlagOn('v8Look')?<ActivitiesV8/>:<LegacyActivities v7={v7}/>;
}

function LegacyActivities({v7}:{v7:boolean}){
 const [items,setItems]=useState<PresetRecord[]>([]);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [draft,setDraft]=useState<Draft>(()=>initial());
 const [editing,setEditing]=useState<string|null>(null);
 const [positions,setPositions]=useState<Record<string,string>>({});
 const reload=async()=>{
  const next=await loadActivityPresets();
  setItems(next);
  setPositions(Object.fromEntries(next.map(x=>[x.id,String(x.position)])));
 };
 useEffect(()=>{
  let alive=true;
  void loadActivityPresets().then(next=>{
   if(!alive)return;
   setItems(next);
   setPositions(Object.fromEntries(next.map(x=>[x.id,String(x.position)])));
  }).catch(e=>{if(alive)setError(e instanceof Error?e.message:'Could not load activities');})
   .finally(()=>{if(alive)setLoading(false)});
  return()=>{alive=false};
 },[]);
 const run=async(f:()=>Promise<unknown>,message:string)=>{
  if(busy)return;
  setBusy(true);setError('');setNotice('');
  try{
   await f();
   await reload();
   setNotice(message);
  }catch(e){setError(e instanceof Error?e.message:'Could not save activity')}
  finally{setBusy(false)}
 };
 const submit=(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  let value:NewPreset;
  try{value=asInput(draft)}catch(e){
   setError(e instanceof Error?e.message:'Invalid activity');return;
  }
  const chosen=editing?items.find(r=>r.id===editing):null;
  if(editing&&!chosen){setError('This activity is no longer available');return;}
  void run(async()=>{
   const api=getPresetApi();
   if(chosen)await api.updatePreset(chosen.id,chosen.version,value);
   else await api.createPreset({...value,position:items.length?
    Math.max(...items.map(x=>x.position))+1:0});
   setEditing(null);setDraft(initial());
  },chosen?'Activity saved':'Activity created');
 };
 const change=(key:keyof Draft,value:string)=>setDraft(prev=>({...prev,[key]:value}));
 const active=items.filter(x=>x.archivedAt===null);
 const archived=items.filter(x=>x.archivedAt!==null);
 const Control=v7?Button:'button';
 return <section aria-label="Activities" className="space-y-4">
  <h2 className="text-title-s font-semibold">Activities</h2>
  <p className="text-label settings-section-meta">Save focus modes and timing for future study sessions. Archiving keeps past sessions intact.</p>
  {loading?<p role="status">Loading activities…</p>:null}
  {error?<p role="alert" className="text-label settings-section-error">{error}</p>:null}
  {notice?<p role="status" className="text-label settings-section-meta">{notice}</p>:null}
  <form aria-label={editing?'Edit activity':'Create activity'} noValidate
   onSubmit={submit} className="space-y-3 rounded-slab border settings-section-card p-4">
   <h3 className="text-body font-semibold">{editing?'Edit activity':'New activity'}</h3>
   <label className="block text-label">Name
    <input className={field} aria-label="Activity name" maxLength={120}
     value={draft.label} onChange={event=>change('label',event.target.value)}/>
   </label>
   {v7?<Picker label="Activity mode" value={presetModes[draft.mode]} options={Object.values(presetModes)}
    onChange={value=>change('mode',value.toLowerCase() as PresetMode)}/>:<label className="block text-label">Mode
    <select className={field} aria-label="Activity mode" value={draft.mode}
     onChange={event=>change('mode',event.target.value)}>
     <option value="pomodoro">Pomodoro</option>
     <option value="flowtime">Flowtime</option>
     <option value="open">Open</option>
    </select>
   </label>}
   <div className="grid grid-cols-2 gap-3">
    {([
     ['focusMinutes','Focus minutes',480],
     ['breakMinutes','Break minutes',180],
     ['longBreakMinutes','Long break minutes',240],
     ['cycles','Cycles',24],
    ] as const).map(([key,label,max])=><label key={key} className="text-label">{label}
     <input type="number" min={1} max={max} step={1} aria-label={label}
      className={field} value={draft[key]}
      onChange={event=>change(key,event.target.value)}/>
    </label>)}
   </div>
   <div className="flex flex-wrap gap-2">
    <Control className={action} type="submit" disabled={busy}>
     {editing?'Save activity':'Create activity'}
    </Control>
    {editing&&<Control className={action} type="button"
     onClick={()=>{setEditing(null);setDraft(initial());setError('')}}
     disabled={busy}>Cancel editing</Control>}
   </div>
  </form>
  {!loading&&<section aria-label="Active activities" className="space-y-2">
   <h3 className="text-body font-semibold">Active ({active.length})</h3>
   {!active.length&&<p className="text-label settings-section-meta">No active activities yet.</p>}
   {active.map(row=><article key={row.id} className="rounded-slab border settings-section-card p-4">
    <h4 className="text-body font-semibold">{row.label}</h4>
    <p className="mt-1 text-label settings-section-meta">{row.mode} · {row.focusMinutes} min focus · {row.breakMinutes} min break · {row.cycles} cycles</p>
    <div className="mt-3 flex flex-wrap items-end gap-2">
     <Control type="button" className={action} disabled={busy}
      onClick={()=>{setEditing(row.id);setDraft(initial(row));setError('')}}
      aria-label={'Edit '+row.label}>Edit</Control>
     <Control type="button" className={action} disabled={busy}
      onClick={()=>void run(()=>getPresetApi().archivePreset(row.id,row.version),'Activity archived')}
      aria-label={'Archive '+row.label}>Archive</Control>
     {/* N220 (Owner report): the order field and its Save sit together on their own line, instead of wrapping apart;
         the input's own label names the activity, which the card already shows. */}
     <div className="activity-order flex basis-full items-center gap-2">
      <label className="flex items-center gap-2 text-label">Order
       <input className={field+' w-20'} type="number" min={0} max={2147483647}
        step={1} aria-label={'Order '+row.label}
        value={positions[row.id]??String(row.position)}
        onChange={event=>setPositions(prev=>({...prev,[row.id]:event.target.value}))}/>
      </label>
      <Control type="button" className={action} disabled={busy}
       aria-label={'Save order '+row.label}
       onClick={()=>{
        const raw=positions[row.id];
        if(raw===undefined||!/^(0|[1-9][0-9]*)$/.test(raw)||
         Number(raw)>2147483647){setError('Order must be a non-negative integer');return}
        void run(()=>getPresetApi().reorderPreset(row.id,row.version,Number(raw)),
         'Activity order saved');
       }}>Save order</Control>
     </div>
    </div>
   </article>)}
  </section>}
  {!loading&&<section aria-label="Archived activities" className="space-y-2">
   <h3 className="text-body font-semibold">Archived ({archived.length})</h3>
   {archived.map(row=><article key={row.id} className="rounded-slab border settings-section-card p-4">
    <h4 className="text-label font-semibold">{row.label}</h4>
    <Control type="button" className={action+' mt-2'} disabled={busy}
     aria-label={'Restore '+row.label}
     onClick={()=>void run(()=>getPresetApi().restorePreset(row.id,row.version),
      'Activity restored')}>Restore</Control>
   </article>)}
  </section>}
 </section>;
}

const modeOptions=(Object.entries(presetModes) as [PresetMode,string][]).map(([value,label])=>({value,label}));
const timingOptions=[
 ['focusMinutes','activity-focus-minutes','Focus minutes',480],['breakMinutes','activity-break-minutes','Break minutes',180],
 ['longBreakMinutes','activity-long-break-minutes','Long break minutes',240],['cycles','activity-cycles','Cycles',24],
] as const;
const activityValues=(row:PresetRecord)=>({...initial(row),position:row.position,archived:row.archivedAt!==null});

function ActivityRow({row,open,onToggle,isCurrent,refresh,onSaved}:{
 row:PresetRecord;open:boolean;onToggle:()=>void;isCurrent:()=>boolean;refresh:()=>void;
 onSaved:(saved:PresetRecord,scope:SettingsOwnerScope)=>Promise<boolean>;
}){
 const version=useRef(row.version);
 const retries=useRef(new Map<string,string>());
 version.current=Math.max(version.current,row.version);
 const editor=useSettingsAutoSave({value:activityValues(row),equal:settingsValuesEqual,restore:restoreChangedSettings,persist:async(next,previous)=>{
  if(!isCurrent())throw new Error('Account changed');
  const scope=captureSettingsOwner();
  const api=settingsPresetWrites(scope,retries.current);
  try{
   const result=next.archived!==previous.archived?
    await (next.archived?api.archivePreset(row.id,version.current):api.restorePreset(row.id,version.current)):
    next.position!==previous.position?await api.reorderPreset(row.id,version.current,next.position):
     await api.updatePreset(row.id,version.current,changedStudyFields(asInput(previous),asInput(next)));
   version.current=Math.max(version.current,result.record.version);
   await onSaved(result.record,scope);
  }catch(error){
   if(isCurrent()&&isSettingsOwnerCurrent(scope))refresh();
   throw new SettingsSaveError(error instanceof Error?error.message:'Could not update the activity.');
  }
 }});
 const current=editor.value;
 return <div className="v8-settings-activity" data-setting-id={`activity-${row.id}`}>
  <SettingLink label={current.label} value={`${presetModes[current.mode]} · ${current.focusMinutes} min focus${current.archived?' · Archived':''}`}
   onOpen={onToggle}/>
  {open&&<div className="v8-settings-activity-editor" role="region" aria-label={current.label}>
   {!current.archived&&<>
    <SettingText id="activity-name" label="Activity name" value={current.label} maxLength={120} onSave={label=>editor.save(activity=>({...activity,label:label.trim()}))}/>
    <SettingSelect id="activity-mode" label="Activity mode" options={modeOptions} value={current.mode}
     onChange={mode=>void editor.save(activity=>({...activity,mode}))}/>
    <div className="v8-setting-grid">{timingOptions.map(([key,id,label,max])=><SettingStepper key={key} id={id} label={label}
     value={Number(current[key])} min={1} max={max} onChange={value=>void editor.save(activity=>({...activity,[key]:String(value)}))}/>)}</div>
    <SettingStepper id="activity-order" label={`Order ${current.label}`} value={current.position} min={0} max={2147483647}
     onChange={position=>void editor.save(activity=>({...activity,position}))}/>
   </>}
   <div className="v8-settings-actions" data-setting-id="activity-archive">
    <button type="button" className={current.archived?'v8-control':'v8-control v8-settings-danger'}
     onClick={()=>void editor.save(activity=>({...activity,archived:!activity.archived}))}>
     {current.archived?'Restore activity':'Archive activity'}
    </button>
   </div>
  </div>}
 </div>;
}

function ActivitiesV8(){
 const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration), mode=getMode();
 return <ActivityList key={`${mode}:${generation}`} generation={generation}/>;
}

function ActivityList({generation}:{generation:number}){
 const queryOptions=activityPresetsQuery(generation);
 const query=useQuery(queryOptions),cache=useQueryClient(),snackbar=useSnackbar(),undo=useUndo();
 const [adding,setAdding]=useState(false),[label,setLabel]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false),mode=getMode();
 const retries=useRef(new Map<string,string>());
 const [params,setParams]=useSearchParams();
 const selected=params.get('activity');
 const isCurrent=()=>generation===authGeneration()&&mode===getMode();
 const items=query.data??[];
 function select(id:string){
  const next=new URLSearchParams(params);
  if(selected===id)next.delete('activity');else next.set('activity',id);
  setParams(next,{replace:true});
 }
 function saved(row:PresetRecord,scope:SettingsOwnerScope){
  return cacheStudyRecord(cache,queryOptions.queryKey,row,
   ()=>isCurrent()&&isSettingsOwnerCurrent(scope),compareActivityPresets);
 }
 async function add(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(lock.current||!isCurrent())return;
  lock.current=true;setBusy(true);setError('');
  try{
   const scope=captureSettingsOwner();
   const api=settingsPresetWrites(scope,retries.current),position=items.reduce((last,row)=>Math.max(last,row.position),-1)+1;
   const {record}=await api.createPreset({...asInput({...defaults,label}),position});
   if(!await saved(record,scope))return;
   setAdding(false);setLabel('');
   undo({message:'Activity created',apply:()=>{},revert:async()=>{
    if(!isCurrent()||!isSettingsOwnerCurrent(scope))return;
    const result=await api.archivePreset(record.id,record.version);
    await saved(result.record,scope);
   },onError:()=>{if(isCurrent()&&isSettingsOwnerCurrent(scope))snackbar.show({message:'Could not undo the change. Try again.'});}});
  }catch(failure){if(isCurrent())setError(failure instanceof Error?failure.message:'Could not add the activity.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <SettingsGroup title="Activities" id="activities">
  {query.isPending&&<Skeleton label="Loading activities" rows={3}/>}
  {query.isError&&<p role="alert">Could not load activities. <button type="button" className="v8-control" onClick={()=>void query.refetch()}>Retry</button></p>}
  {query.isSuccess&&<>
   <div data-setting-id="add-activity" className="v8-settings-actions">
    {!adding&&<button type="button" className="v8-control" onClick={()=>setAdding(true)}>Add activity</button>}
   </div>
   {adding&&<form onSubmit={add} className="v8-settings-activity-editor">
    <label className="v8-setting-field">Activity name
     <input required className="v8-control v8-setting-input" maxLength={120} value={label} onChange={event=>setLabel(event.currentTarget.value)}/>
    </label>
    {error&&<p role="alert">{error}</p>}
    <div className="v8-settings-actions">
     <button type="button" className="v8-control" disabled={busy} onClick={()=>{setAdding(false);setLabel('');setError('');}}>Cancel</button>
     <button type="submit" className="v8-control v8-primary" disabled={busy||!label.trim()}>Create activity</button>
    </div>
   </form>}
   {items.length===0&&!adding&&<p>No activities yet.</p>}
   {items.map(row=><ActivityRow key={row.id} row={row} open={selected===row.id} onToggle={()=>select(row.id)}
    isCurrent={isCurrent} refresh={()=>void query.refetch()} onSaved={saved}/>)}
  </>}
 </SettingsGroup>;
}
