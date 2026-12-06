import {Link} from 'react-router';
import {CalendarClock, Mail, Moon, Package} from 'lucide-react';
import type {LifeTodaySummary} from '../../../data/life/today';
import type {MoneyTodayCard as MoneyModel} from '../../../data/money/contract';
import {formatDateTime, formatDuration, formatShortDate} from '../../../lib/format';
import MoneyTodayCard from '../../money/MoneyTodayCard';
import {AddLifeCalendarItem} from '../../life/CalendarItem';

const icons = {delivery: Package, seminar: CalendarClock, deadline: CalendarClock, mail: Mail, sleep: Moon};

export function LifeTodayCard({life, money, zone}: {
  life: LifeTodaySummary | null | undefined;
  money?: MoneyModel;
  zone: string;
}) {
  const moneyRow = money && !money.hidden;
  const rows = (life?.rows ?? []).slice(0, moneyRow ? 3 : 4);
  return <section className="v7-card v7-today-life" aria-label="Life">
    <div className="v7-card-heading"><h2>Life</h2><Link to="/life">Open Life</Link></div>
    {rows.length === 0 && !moneyRow && <p>No Life items for today.</p>}
    <ul aria-label="Life highlights">
      {rows.map(row => {
        const Icon = icons[row.kind];
        const event = (row.kind === 'seminar' || row.kind === 'deadline') && row.at !== null
          ? {kind: row.kind, title: row.title, occurred_at: row.at, schedule_precision: row.schedule_precision, schedule_date: row.schedule_date} : null;
        const date = row.measured_on ? formatShortDate(row.measured_on, {zone}) :
          event && (row.schedule_precision === 'date' ? formatShortDate(row.schedule_date ?? event.occurred_at, {zone}) : formatDateTime(event.occurred_at, {zone}));
        const detail = [date,
          row.minutes === null ? row.detail : formatDuration(row.minutes)].filter(Boolean).join(' · ');
        return <li key={row.id} className="v7-today-life-row">
          <Icon size={18} aria-hidden="true"/>
          <div><strong>{row.title}</strong>{detail && <small>{detail}</small>}</div>
          {event && <AddLifeCalendarItem item={event}/>}
        </li>;
      })}
      {moneyRow && <li><MoneyTodayCard card={money} embedded/></li>}
    </ul>
  </section>;
}
