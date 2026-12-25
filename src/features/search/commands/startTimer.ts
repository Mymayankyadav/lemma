import type {StudyEntryRecord,StudyLinks} from '../../../data/study/contract';
import {recentSession} from '../../../ui/v7/recentScope';

export type StartedTimer = {
  kind:'started'; invocationId:string; record:StudyEntryRecord; undo:()=>Promise<void>;
};
export type TimerResult =
  | StartedTimer
  | {kind:'existing';record:StudyEntryRecord}
  | {kind:'uncertain';check:()=>Promise<TimerResult>};

export function untouched(first:StudyEntryRecord,active:StudyEntryRecord|null) {
  return !!active && first.id===active.id && first.version===active.version && active.status==='running' &&
    !active.reflection && !active.rating && !active.savedAt && !active.excludedIntervals?.length &&
    active.intervals.length===1 && active.intervals[0].kind==='focus' && !active.intervals[0].end;
}

/** The caller owns navigation. One private preset identifies this attempt if the start reply is lost. */
export async function startTimer(input:{
  invocationId:string; minutes:number; intent:string; links?:StudyLinks;
  assertCurrent:()=>void; checking?:()=>void;
}):Promise<TimerResult> {
  const {invocationId,minutes,intent,links,assertCurrent}=input;
  if(!Number.isInteger(minutes)||minutes<1||minutes>480)throw Error('Timers run from 1 to 480 minutes.');
  const owner=recentSession();
  const assertOwner=()=>{if(owner!==recentSession())throw Error('Your account changed.');};
  const [{getStudyApi},{getPresetApi},{announceFocusChange}]=await Promise.all([
    import('../../../data/study'),import('../../../data/presets'),import('../../../app/v7/focus'),
  ]);
  assertCurrent();
  const study=getStudyApi(),presets=getPresetApi();
  const active=await study.activeStudyEntry();
  assertCurrent();
  if(active)return {kind:'existing',record:active};
  const {record:preset}=await presets.createPreset({label:minutes+'-minute focus',mode:'pomodoro',
    focusMinutes:minutes,breakMinutes:5,longBreakMinutes:15,cycles:1});
  async function discardPreset() {
    assertOwner();
    await presets.deletePreset(preset.id,preset.version).catch(()=>undefined);
  }
  async function finish(record:StudyEntryRecord):Promise<StartedTimer> {
    assertOwner();
    const archived=await presets.archivePreset(preset.id,preset.version).then(()=>true,()=>false);
    assertOwner();
    announceFocusChange();
    return {kind:'started',invocationId,record,async undo(){
      assertOwner();
      const current=await study.activeStudyEntry();
      assertOwner();
      if(!untouched(record,current))throw Error('This timer changed.');
      await study.discardStudyEntry(record.id,record.version);
      assertOwner();
      if(!archived)await presets.archivePreset(preset.id,preset.version);
      assertOwner();announceFocusChange();
    }};
  }
  async function check():Promise<TimerResult> {
    assertOwner();
    let actual:StudyEntryRecord|null;
    try {actual=await study.activeStudyEntry();}
    catch {return {kind:'uncertain',check};}
    assertOwner();
    if(actual?.presetId===preset.id)return finish(actual);
    await discardPreset();
    if(actual)return {kind:'existing',record:actual};
    throw Error('The timer did not start.');
  }
  try {assertCurrent();}
  catch(error){await discardPreset();throw error;}
  let entry:StudyEntryRecord;
  try {
    const starting=await study.startStudyEntry({...links,intent,source:'timer',presetId:preset.id});
    entry=starting.record;
  } catch {
    assertOwner();input.checking?.();
    return check();
  }
  return finish(entry);
}
