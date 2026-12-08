import {instantInZone, zonedInput} from '../../features/calendar/block-sheet/blockTime';
import {getDemoProfile, getMode} from '../mode';
import {getStudyApi} from '../study';
import {getTaskApi, type TaskDue} from '../tasks';
import {lifeAccountGuard, runLifeCommand} from './lifeCommands';
import {isLifeCivilDate, lifeHttpUrl, type LifeActionDraft} from './prefill';
import type {LifeActionReceipt} from './rowActions';

type CalendarDetails = {place: string; link: string};

export function lifeDraftInstant(draft: LifeActionDraft, zone: string): string | null {
  const wall = draft.date + 'T' + draft.time;
  if (draft.exactAt && Number.isFinite(Date.parse(draft.exactAt)) && zonedInput(draft.exactAt, zone) === wall) {
    return new Date(draft.exactAt).toISOString();
  }
  return instantInZone(wall, zone);
}

function saveDemoCalendarDetails(key: string, id: string, details?: CalendarDetails) {
  const values = JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, CalendarDetails>;
  if (details) values[id] = details;
  else delete values[id];
  sessionStorage.setItem(key, JSON.stringify(values));
}

export async function saveLifeAction(
  kind: 'task' | 'calendar',
  draft: LifeActionDraft,
  zone: string,
): Promise<LifeActionReceipt> {
  const title = draft.title.trim(), place = draft.place.trim(), link = lifeHttpUrl(draft.link);
  if (!title || title.length > 240) throw new Error('Enter a title of up to 240 characters.');
  if (place.length > 240) throw new Error('Use up to 240 characters for the place.');
  if (draft.link.trim() && !link) throw new Error('Enter a valid HTTP or HTTPS link.');
  if ((draft.date && !isLifeCivilDate(draft.date)) || (draft.time && !draft.date)) throw new Error('Choose a valid date.');
  const startsAt = (draft.time || kind === 'calendar') ? lifeDraftInstant(draft, zone) : null;
  if (!startsAt && (draft.time || kind === 'calendar')) throw new Error('Choose a valid date and time.');
  const mode = getMode(), profile = getDemoProfile();
  const verifyOwner = lifeAccountGuard();
  const verify = () => {
    if (getMode() !== mode || (mode === 'demo' && getDemoProfile() !== profile)) throw new Error('The current account changed.');
    if (mode === 'live') verifyOwner();
  };
  verify();

  if (kind === 'task') {
    const due: TaskDue = startsAt ? {kind: 'instant', at: startsAt} :
      draft.date ? {kind: 'date', date: draft.date} : {kind: 'none'};
    const api = getTaskApi();
    const {record} = await api.createTask({title, body: [place, link].filter(Boolean).join('\n'), due});
    verify();
    return {undo: async () => {
      verify();
      // Tasks start at version 1. The live adapter reads the record after the
      // command, so record.version can already include another device's edit.
      await api.deleteTask(record.id, 1);
      verify();
    }};
  }

  if (!startsAt) throw new Error('Choose a valid date and time.');
  if (!Number.isInteger(draft.durationMinutes) || draft.durationMinutes < 1 || draft.durationMinutes > 1440) {
    throw new Error('Choose a duration from 1 minute to 24 hours.');
  }
  const endsAt = new Date(Date.parse(startsAt) + draft.durationMinutes * 60_000).toISOString();
  const api = getStudyApi();
  if (mode === 'live') {
    const {data, error} = await runLifeCommand('life_save_calendar', {title, startsAt, endsAt, zone, place, link}, verify);
    if (error || data?.status !== 'applied' || typeof data.id !== 'string' || !Number.isSafeInteger(data.version)) {
      throw new Error('This calendar block could not be saved.');
    }
    return {undo: async () => {
      verify();
      await api.deleteCalendarBlock(data.id, data.version);
      verify();
    }};
  }

  const {record} = await api.createCalendarBlock({kind: 'busy', title, startsAt, endsAt, timeZone: zone});
  verify();
  const detailsKey = 'lemma.demo.life-calendar.' + profile;
  if (place || link) {
    try {
      saveDemoCalendarDetails(detailsKey, record.id, {place, link});
    } catch {
      await api.deleteCalendarBlock(record.id, record.version);
      throw new Error('The calendar details could not be saved in this browser.');
    }
  }
  return {undo: async () => {
    verify();
    await api.deleteCalendarBlock(record.id, record.version);
    if (place || link) saveDemoCalendarDetails(detailsKey, record.id);
    verify();
  }};
}
