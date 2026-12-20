import type {HomeSummary, TodayNeedsYou} from '../../../data/types';
import {formatShortDate, formatTimeLeft} from '../../../lib/format';
import {calendarBlockDraft} from '../../calendar/block-sheet/blockDraft';
import {instantInZone} from '../../calendar/block-sheet/blockTime';
import {dayKey, shiftDay, validDayKey} from '../../calendar/model';
import {hiddenAmount, maskMoney, moneyText} from '../../money/format';

type Candidate<K extends keyof TodayNeedsYou> = TodayNeedsYou[K] extends (infer T)[] ? T : NonNullable<TodayNeedsYou[K]>;
export type TodayApproval = Candidate<'approvals'>;
export type TodayDrive = Candidate<'drive'>;
export type TodayBill = Candidate<'bills'>;
export type TodayMailDeadline = Candidate<'mailDeadlines'>;
export type TodayReading = Candidate<'reading'>;

type Row<K, T> = {kind: K; item: T; key: string; title: string; detail?: string};

export type NeedsYouRow = Row<'approval', TodayApproval> | Row<'drive', TodayDrive> | Row<'bill', TodayBill> |
  Row<'mail', TodayMailDeadline> | Row<'review', number> | Row<'research', Candidate<'research'>> | Row<'reading', TodayReading>;

export const todayNeedsYouLimit = 3;

type Options = {
  day: string;
  zone: string;
  now: number;
  hideLife: boolean;
  moneyEnabled: boolean;
  moneyLocked: boolean;
  amountsRevealed: boolean;
  readerEnabled: boolean;
  localReading?: TodayReading | null;
  /** Settled Today separates upcoming items and avoids repeating the current review. */
  settled?: boolean;
  reviewInNow?: boolean;
  comingUp?: boolean;
};

const withKey = <K extends string, T extends {id: string}>(kind: K, item: T, title: string, detail?: string): Row<K, T> =>
  ({kind, item, key: `${kind}:${item.id}`, title, detail});

const endsLater = <T extends {expiresAt: string}>(items: readonly T[], now: number) =>
  items.filter(item => Date.parse(item.expiresAt) > now).sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));

export function buildTodayNeedsYou(home: HomeSummary, options: Options): NeedsYouRow[] {
  const {now, day, zone, hideLife, moneyEnabled, moneyLocked, amountsRevealed, readerEnabled, localReading, settled, reviewInNow, comingUp} = options;
  const data = home.life?.needsYou;
  const money = moneyEnabled && home.money && !home.money.hidden ? home.money : null;
  const moneyHidden = Boolean(money?.blurAmounts && !amountsRevealed);
  const moneyDay = data?.billDay ?? null;
  const billDay = validDayKey(moneyDay) ? moneyDay : day;
  const through = shiftDay(billDay, 3);
  const time = {zone, now: new Date(now)};
  const rows: NeedsYouRow[] = [];

  if (!hideLife && !comingUp) {
    rows.push(...endsLater(data?.approvals ?? [], now).map(item => withKey('approval', item, item.host, item.request)));
    rows.push(...endsLater(data?.drive ?? [], now).map(item => withKey('drive', item, item.task)));
  }

  if (money && (!settled || comingUp)) {
    const bills = (data?.bills ?? []).filter(item => validDayKey(item.dueOn) && item.dueOn >= billDay && item.dueOn <= through)
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    rows.push(...bills.map(item => {
      const title = moneyLocked ? 'Upcoming bill' : moneyHidden ? maskMoney(item.label) : item.label;
      const amount = moneyLocked ? '' : moneyHidden ? hiddenAmount : item.amountMinor === null ? '' : moneyText(Math.abs(item.amountMinor));
      const due = formatTimeLeft({kind: 'date', date: item.dueOn}, {zone: 'UTC', now: `${billDay}T12:00:00Z`});
      return withKey('bill', item, title, amount ? `${due} · ${amount}` : due);
    }));
  }

  if (!hideLife) {
    rows.push(...(data?.mailDeadlines ?? []).filter(item => item.scheduleDate ? validDayKey(item.scheduleDate) && item.scheduleDate >= (comingUp?shiftDay(day,2):day) && (comingUp ? item.scheduleDate <= shiftDay(day, 3) : !settled || item.scheduleDate <= shiftDay(day, 1))
      : Date.parse(item.at) >= now && (!comingUp || dayKey(new Date(item.at),zone)>=shiftDay(day,2)) && (comingUp ? dayKey(new Date(item.at), zone) <= shiftDay(day, 3) : !settled || dayKey(new Date(item.at), zone) <= shiftDay(day, 1))).map(item => withKey('mail', item, item.title,
      item.scheduleDate ? formatShortDate(item.scheduleDate, time) : formatTimeLeft({kind: 'instant', at: item.at}, time))));
  }

  if (home.due > 0 && !reviewInNow && !comingUp) rows.push({kind: 'review', item: home.due, key: 'review', title: `${home.due} ${home.due === 1 ? 'card' : 'cards'} due`});

  if (readerEnabled && !settled && !comingUp) {
    if (!hideLife) rows.push(...(data?.research ?? []).filter(item => item.reportId?.trim()).map(item => withKey('research', item, item.question)));
    const reading = data?.reading ?? localReading;
    if (reading) rows.push(withKey('reading', reading, reading.title));
  }
  return rows;
}

/** Exact arrivals keep their offset. A date-only deadline starts as an editable 09:00 draft on the announced day. */
export function todayMailCalendar(item: TodayMailDeadline, zone: string) {
  const startsAt = item.scheduleDate ? instantInZone(`${item.scheduleDate}T09:00`, zone) : item.at;
  if (!startsAt || !Number.isFinite(Date.parse(startsAt))) return null;
  const draft = calendarBlockDraft({kind: 'busy', title: item.title.slice(0, 200), startsAt, minutes: 15,
    zone, projectId: null, taskId: null});
  return {date: dayKey(new Date(startsAt), zone), draft};
}
