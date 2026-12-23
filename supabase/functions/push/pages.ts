import {pageNotice,type PageNotice} from '../notify/page.ts';
import type {Sender} from './fcm.ts';

type Pending = {owner_id:string; send_id:string};
type Target = PageNotice & {token:string; zone?:string; quiet?:{start?:string;end?:string}};
export interface PagesDb {
  pending(): Promise<Pending[]>;
  claimPage(owner:string, send:string): Promise<Target|null>;
}

function quietNow(page:Target, now:number) {
  const clock = (s:string|undefined,fallback:string) =>
    s && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : fallback;
  const start = clock(page.quiet?.start,'22:00'), end = clock(page.quiet?.end,'07:00');
  const time = new Intl.DateTimeFormat('en-GB',{timeZone:page.zone || 'UTC',hourCycle:'h23',
    hour:'2-digit',minute:'2-digit'}).format(now);
  return start > end ? time >= start || time < end : time >= start && time < end;
}

/** Owner-initiated sends have their own per-hour bound and one-time claim.
 * This minute job never reads or reserves a reminder slot. */
export async function sendPages(db:PagesDb,sender:Sender,now:number) {
  const summary = {sent:0,failed:0};
  const pending = await db.pending();
  async function deliver() {
    for (let item = pending.shift(); item; item = pending.shift()) {
      try {
        const page = await db.claimPage(item.owner_id,item.send_id);
        if (!page || page.id !== item.send_id) continue;
        const ttlSeconds = Math.floor((Date.parse(page.created_at)+86_400_000-now)/1000);
        if (!(ttlSeconds > 0 && ttlSeconds <= 86_400)) continue;
        const message = pageNotice(item.owner_id,page);
        if (quietNow(page,now)) message.silent = 'true';
        const result = await sender.send(page.token,message,{collapseKey:'page-'+page.id,ttlSeconds});
        if (result === 'sent') summary.sent++;
        else summary.failed++;
      } catch { summary.failed++; }
    }
  }
  await Promise.all(Array.from({length:Math.min(4,pending.length)},deliver));
  return summary;
}
