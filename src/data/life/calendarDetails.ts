import {getDemoProfile} from '../mode';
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
