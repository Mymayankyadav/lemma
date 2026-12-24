import type {Part} from '../../../actions';
import {addDays,wall} from '../../../actions/words';
import {getApi} from '../../../data';
import {getStudyApi} from '../../../data/study';
import {dayBounds} from '../../../lib/effort';
import {busyBlocks} from '../../../platform/calendar';
import {readDevicePref} from '../../../platform/device';
import {isNative} from '../../../platform/native';
import {recentSession} from '../../../ui/v7/recentScope';
import {freeWindows,type PlannerAvailability,type PlannerPlacement} from '../../planner/model';
import {instantInZone} from '../../calendar/block-sheet/blockTime';

/** A calendar that the user chose but that could not be read is unknown.
 * Never turn a missing permission or a failed read into an open slot. */
async function phone(start:string,end:string,zone:string,current:()=>boolean) {
  if (!isNative() || !readDevicePref('calendarSync',false)) return [];
  const calendarIds=readDevicePref<string[]>('busyCalendars',[]);
  if (!calendarIds.length) return [];
  const {platformPort}=await import('../../../platform/port');
  const adapter=await platformPort.native();
  if (!current()) return null;
  const {busy}=await adapter.calendarBusy({from:Date.parse(start),to:Date.parse(end),calendarIds});
  if (!Array.isArray(busy) || busy.some(b=>!Number.isFinite(b.start)||!Number.isFinite(b.end)||b.end<=b.start)) return null;
  return busyBlocks(busy,zone);
}

export async function availableWeek(today:string,zone:string,session:string):Promise<PlannerAvailability|null> {
  return availableRange(addDays(today,1),addDays(today,7),zone,session);
}

export async function availableRange(from:string,through:string,zone:string,session:string):Promise<PlannerAvailability|null> {
  const current=()=>session===recentSession();
  if (!current()) return null;
  try {
    const {start}=dayBounds(from,zone),{end}=dayBounds(through,zone);
    const api=getStudyApi();
    const [settings,blocks,savedEntries,device]=await Promise.all([
      getApi().getSettings(),api.listCalendarBlocks({start,end}),api.listStudyEntries({start,end}),
      phone(start,end,zone,current),
    ]);
    if (!current() || !device) return null;
    const input={from,through,timeZone:zone,planning:settings.planning,blocks:[...blocks,...device],savedEntries};
    return freeWindows(input)===null ? null : input;
  } catch { return null; }
}

export function calendarSuggestion(timer:Part<'timerStart'>,placement:PlannerPlacement,zone:string):Part<'blockAdd'>|undefined {
  const {date,time}=wall(placement.start,zone), {path,minutes}=timer.values;
  // A repeated wall clock hour must not move a suggested instant by an hour.
  const instant=instantInZone(date+'T'+time,zone);
  if (!instant || Date.parse(instant)!==Date.parse(placement.start)) return;
  return {...timer,action:'blockAdd',values:{date,time,kind:'study',minutes,path:path??null,
    title:path?.step?.title ?? path?.title ?? 'Focus'}};
}
