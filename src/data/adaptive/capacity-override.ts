import {authGeneration} from '../authBoundary';
import {getMode} from '../mode';

const demoKey = 'lemma.demo.capacity-overrides';

export function demoCapacityOverrides(): Record<string, number> {
  try {
    return JSON.parse(sessionStorage.getItem(demoKey) ?? '{}');
  } catch {
    return {};
  }
}

export async function readCapacityOverrides(from: string, to: string): Promise<Record<string, number>> {
  if (getMode() === 'demo') {
    return Object.fromEntries(Object.entries(demoCapacityOverrides()).filter(([day])=>day>=from&&day<=to));
  }
  const generation=authGeneration();
  const {liveClient}=await import('../live/client');
  const {data,error}=await liveClient().from('capacity_overrides').select('on_date,minutes').gte('on_date',from).lte('on_date',to);
  if (generation!==authGeneration()) throw new Error('Your account changed.');
  if (error) throw error;
  return Object.fromEntries(data.map(row=>[row.on_date,row.minutes]));
}

export async function setDayCapacity(day: string, minutes: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isInteger(minutes) || minutes < 0 || minutes > 1440) {
    throw new Error('Choose a valid study duration.');
  }
  if (getMode() === 'demo') {
    sessionStorage.setItem(demoKey, JSON.stringify({...demoCapacityOverrides(),[day]:minutes}));
    return;
  }
  const generation = authGeneration();
  const {liveClient} = await import('../live/client');
  const db = liveClient();
  // The versioned command arbitrates with a change from another device. Re-read once if that device won.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (generation !== authGeneration()) throw new Error('Your account changed.');
    const row = await db.from('capacity_overrides').select('id,version,minutes').eq('on_date',day).maybeSingle();
    if (row.error) throw row.error;
    if (generation !== authGeneration()) throw new Error('Your account changed.');
    if (row.data?.minutes === minutes) return;
    const receipt = await db.rpc('adaptive_facts_command',{p:{
      schemaVersion:1,operationId:crypto.randomUUID(),resource:'capacity_overrides',
      operation:row.data ? 'update' : 'create',
      target:row.data ? {id:row.data.id} : {id:crypto.randomUUID()},
      patch:{...(!row.data && {on_date:day}),minutes,reason:'Time available today'},
      ...(row.data && {expectedVersion:row.data.version}),
    }});
    if (receipt.error && receipt.error.code !== '23505') throw receipt.error;
    if (!receipt.error && receipt.data?.status === 'ok') return;
    if (!receipt.error && receipt.data?.status !== 'conflict') break;
  }
  throw new Error('Could not save the study time. Try again.');
}

export type CapacityChange = {
  preflight: () => Promise<void>;
  undo: () => Promise<void>;
};

/** A short-lived reversal never retries over a newer choice on another device. */
export async function changeTodayCapacity(day:string, minutes:number|null):Promise<CapacityChange> {
  if(!/^\d{4}-\d\d-\d\d$/.test(day) || (minutes!==null &&
    (!Number.isInteger(minutes)||minutes<0||minutes>1440))) throw Error('Choose a valid study duration.');
  const generation=authGeneration(),mode=getMode();
  const current=()=>{
    if(generation!==authGeneration()||mode!==getMode()) throw Error('Your account changed.');
  };
  const changed=()=>{throw Error('The time available has changed.');};
  if(mode==='demo'){
    const before=demoCapacityOverrides()[day]??null;
    const save=(value:number|null)=>{
      const all=demoCapacityOverrides();
      if(value===null)delete all[day];else all[day]=value;
      if(Object.keys(all).length)sessionStorage.setItem(demoKey,JSON.stringify(all));
      else sessionStorage.removeItem(demoKey);
    };
    if(minutes===null&&before!==null&&before!==0)changed();
    save(minutes);
    const preflight=async()=>{
      current();
      if((demoCapacityOverrides()[day]??null)!==minutes)changed();
    };
    return {preflight,undo:async()=>{await preflight();current();save(before);}};
  }

  const {liveClient}=await import('../live/client');
  const db=liveClient();
  const read=async()=>{
    current();
    const {data,error}=await db.from('capacity_overrides').select('id,version,minutes,reason').eq('on_date',day).maybeSingle();
    current();
    if(error)throw error;
    return data;
  };
  type Target={id:string;version:number};
  const write=async(row:Target|null,value:number|null,reason:string|null):Promise<Target|null>=>{
    current();
    if(!row&&value===null)return null;
    const id=row?.id??crypto.randomUUID();
    const {data,error}=await db.rpc('adaptive_facts_command',{p:{
      schemaVersion:1,operationId:crypto.randomUUID(),resource:'capacity_overrides',
      operation:value===null?'delete':row?'update':'create',target:{id},
      ...(row&&{expectedVersion:row.version}),
      patch:value===null?{}:{...(!row&&{on_date:day}),minutes:value,reason},
    }});
    current();
    if(error)throw error;
    const receipt=data?.changed?.[0];
    if(data?.status!=='ok'||receipt?.id!==id||!Number.isSafeInteger(receipt.version)||
       receipt.version!==(row?.version??0)+1)changed();
    return value===null?null:{id,version:receipt.version};
  };
  const before=await read();
  if(minutes===null&&before&&before.minutes!==0)changed();
  const after=await write(before,minutes,'Time available today');
  const preflight=async()=>{
    const latest=await read();
    if(latest?.id!==after?.id||latest?.version!==after?.version)changed();
  };
  return {preflight,undo:async()=>{
    await preflight();
    await write(after,before?.minutes??null,before?.reason??null);
  }};
}
