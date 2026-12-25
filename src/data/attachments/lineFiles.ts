import {getMode} from '../mode';
import {isNative} from '../../platform/native';
import {lineOn} from '../../ui/line/flag';
import {recentSession} from '../../ui/v7/recentScope';
import {isFlagOn} from '../../flags';
import {isPdfFile} from '../../pdf/validate';
import {byteLimit,incomingIntake,webInputs,type Intake} from './intake';

/** A rejected local oversized PDF has one possible use: drawing a smaller
 * replacement. This is deliberately separate from Intake's destination
 * vault. Native references and pasted files cannot enter this store. */
const originals=new WeakMap<Intake,Map<string,File>>();
function keepLocal(draft:Intake,ref:string,file:File) {
  let held=originals.get(draft);
  if (!held) {
    const rows=new Map<string,File>();
    originals.set(draft,rows);
    const off=draft.subscribe(()=>{
      for (const key of rows.keys()) {
        if (!draft.current()||!draft.get().items.some(item=>item.ref===key)) rows.delete(key);
      }
      if (!rows.size) {originals.delete(draft);off();}
    });
    held=rows;
  }
  held.set(ref,file);
}
export function localSource(draft:Intake,ref:string) {
  if (draft.current()&&draft.get().items.some(item=>item.ref===ref&&item.reason)) return originals.get(draft)?.get(ref);
}
export function addLocal(draft:Intake,files:readonly File[],replace?:string) {
  if (!draft.current()) return;
  const before=new Set(draft.get().items.map(item=>item.ref));
  draft.add(webInputs(files),replace);
  const next=draft.get().items.filter(item=>!before.has(item.ref));
  next.forEach((item,i)=>{
    const file=files[i];
    if (item.reason && file?.size>byteLimit && isPdfFile(file)) keepLocal(draft,item.ref,file);
  });
}
export const fileBarEnabled=()=>lineOn()&&isFlagOn('fileIntake');
export const nativePick=()=>isNative()&&getMode()==='live';
export async function addPicked(owner:string,files?:readonly File[],draft?:Intake,replace?:string) {
  if (owner!==recentSession() || !fileBarEnabled()) return;
  const intake=draft??incomingIntake();
  if (files?.length) addLocal(intake,files,replace);
  else if (nativePick()) {
    const {pickNative}=await import('./android');
    if (owner!==recentSession()||!intake.current()||!fileBarEnabled()) return;
    await pickNative(intake,replace);
  }
  return intake.current() && owner===recentSession() && intake.get().items.length>0;
}
