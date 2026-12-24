import {getDemoProfile, getMode} from '../mode';
import {liveClient} from '../live/client';
import {getStudyApi} from '../study';
import {lifeAccountGuard} from './lifeCommands';

export const LIFE_CALENDAR_PAGE_SIZE = 20;
export type LifeCalendarEntry = {
  id: string; title: string; startsAt: string; endsAt: string; timeZone: string;
  status: string; place: string; link: string;
};

export async function listLifeCalendarDetails(demo: boolean, offset = 0): Promise<LifeCalendarEntry[]> {
  if (demo) {
    const details = JSON.parse(sessionStorage.getItem('lemma.demo.life-calendar.' + getDemoProfile()) ?? '{}') as
      Record<string, {place: string; link: string}>;
    // The demo adapter holds a finite local collection and imposes no server
    // page limit. Intersect with its real blocks so edits/delete/Undo all work.
    const blocks = await getStudyApi().listCalendarBlocks({start: '0001-01-01T00:00:00Z', end: '9999-12-31T23:59:59Z'});
    return blocks.filter(block => details[block.id]).map(block => ({...block, ...details[block.id]}))
      .sort((a, b) => b.startsAt.localeCompare(a.startsAt) || a.id.localeCompare(b.id))
      .slice(offset, offset + LIFE_CALENDAR_PAGE_SIZE + 1);
  }
  const verify = lifeAccountGuard();
  verify();
  const {data, error} = await liveClient().from('calendar_blocks')
    .select('id,title,starts_at,ends_at,time_zone,status,details:life_calendar_details!inner(place,link)')
    .order('starts_at', {ascending: false}).order('id').range(offset, offset + LIFE_CALENDAR_PAGE_SIZE);
  verify();
  if (error) throw new Error('Saved calendar details could not be loaded.');
  return (data ?? []).map(row => {
    const details = (Array.isArray(row.details) ? row.details[0] : row.details) as {place: string; link: string};
    return {id: row.id, title: row.title, startsAt: row.starts_at, endsAt: row.ends_at,
      timeZone: row.time_zone, status: row.status, place: details.place, link: details.link};
  });
}

export type CalendarPlace = Pick<LifeCalendarEntry, 'place' | 'link'>;

/** Read only the selected blocks. The details table is restricted to its first-party owner. */
export async function placesOf(ids: readonly string[]): Promise<Record<string, CalendarPlace>> {
  const keys = [...new Set(ids.filter(Boolean))];
  const result: Record<string, CalendarPlace> = Object.create(null);
  if (!keys.length) return result;
  if (getMode() === 'demo') {
    const raw = sessionStorage.getItem('lemma.demo.life-calendar.' + getDemoProfile());
    const details = JSON.parse(raw ?? '{}') as Record<string, CalendarPlace>;
    for (const id of keys) {
      if (Object.hasOwn(details, id)) result[id] = {place: details[id].place, link: details[id].link};
    }
    return result;
  }

  const verify = lifeAccountGuard();
  for (let i = 0; i < keys.length; i += 50) {
    verify();
    const {data, error} = await liveClient().from('life_calendar_details').select('id,place,link').in('id', keys.slice(i, i + 50));
    verify();
    if (error) throw new Error('Saved calendar details could not be loaded.');
    for (const {id, place, link} of data ?? []) result[id] = {place, link};
  }
  return result;
}
