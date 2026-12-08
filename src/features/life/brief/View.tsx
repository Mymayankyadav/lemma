import {CalendarDays, Clock3, Package} from 'lucide-react';
import {useState} from 'react';
import {Link} from 'react-router';
import {formatClock, formatDateTime, formatDuration, formatShortDate} from '../../../lib/format';
import {Button} from '../../../ui/v7/Controls';
import {Sheet} from '../../../ui/v7/Sheet';
import {Banner, ListRow, Skeleton} from '../../../ui/v8';
import {shiftDay} from '../../calendar/model';
import {LifeEmpty, LifeStatus, useLifeOffline} from '../LifeStates';
import {LifeWeekChart} from '../WeekChart';
import {LifeStudyGoalSummary, lifeGoalLine, useLifeStudyGoal} from '../StudyGoal';
import {useLifeBrief} from './read';
import {narrativePrompt, type Brief, type BriefPeriod} from './rules';
import '../web/life.css';
import './brief.css';

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function ContextForChat({brief, v8 = false}: {brief: Brief; v8?: boolean}) {
  const [expanded, setExpanded] = useState(false);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'error'>('idle');
  const prompt = narrativePrompt(brief);
  const Action = v8 ? 'button' : Button;
  const className = v8 ? 'v8-control v8-action-button' : undefined;
  return <section className="life-feed-group">
    <Action type="button" className={className} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>Write with a chat</Action>
    {expanded && <>
      <label htmlFor="life-brief-context">Prompt and Life context for your chat</label>
      <textarea id="life-brief-context" className="v7-input" readOnly rows={5} value={prompt}/>
      <Action type="button" className={className} onClick={async () => {
        try { await navigator.clipboard.writeText(prompt); setCopy('copied'); }
        catch { setCopy('error'); }
      }}>Copy prompt and context</Action>
      {copy === 'copied' && <p role="status">Copied. Paste it into your chat.</p>}
      {copy === 'error' && <p role="status">Select and copy the prompt above.</p>}
    </>}
  </section>;
}

function BriefReport({brief, zone}: {brief: Brief; zone: string}) {
  const weekly = brief.period === 'weekly';
  return <>
    {weekly && <p>{formatShortDate(brief.first, {zone})} – {formatShortDate(brief.today, {zone})}</p>}
    <section className="life-feed-group">
      <h2>Study progress</h2>
      <p>{formatDuration(brief.logged)} logged · {plural(brief.due, 'card')} due now</p>
      {weekly && <ul className="life-brief-days" aria-label="Study by day">
        {brief.daily.map(day => <li key={day.day}><span>{formatShortDate(day.day, {zone})}</span><strong>{formatDuration(day.study)}</strong></li>)}
      </ul>}
    </section>
    <section className="life-feed-group">
      <h2>Calendar</h2>
      {brief.calendar.length ? <ul className="life-brief-list">{brief.calendar.slice(0, weekly ? 7 : 5).map(block => <li key={block.id}>
        <span>{weekly ? formatDateTime(block.startsAt, {zone}) : formatClock(block.startsAt, {zone})}</span>
        <strong>{block.title}</strong>
      </li>)}</ul> : <p>{weekly ? 'No blocks in this period.' : 'No more calendar blocks today.'}</p>}
      <Link to="/calendar">Open Calendar</Link>
    </section>
    <section className="life-feed-group">
      <h2>Deliveries</h2>
      {brief.deliveries.length ? <ul className="life-brief-list">{brief.deliveries.slice(0, 3).map(row => <li key={row.id}><strong>{row.title}</strong><span>{row.summary}</span></li>)}</ul> :
        <p>No delivery updates.</p>}
    </section>
    <section className="life-feed-group">
      <h2>Seminars and deadlines</h2>
      {brief.events.length ? <ul className="life-brief-list">{brief.events.slice(0, 5).map(row => <li key={row.id}>
        <span>{row.schedule_precision === 'unknown' ? 'Date to confirm' : row.schedule_precision === 'date' ?
          formatShortDate(row.schedule_date ?? row.occurred_at, {zone}) : formatDateTime(row.occurred_at, {zone})}</span><strong>{row.title}</strong>
      </li>)}</ul> : <p>No seminars or deadlines in this period.</p>}
    </section>
    <section className="life-feed-group">
      <h2>Sleep and screen time</h2>
      {brief.averageSleep === null || brief.averageStudyOnSleepDays === null ? <p>No sleep data for this period.</p> :
        <p>{formatDuration(brief.averageSleep)} {weekly ? `average sleep across ${plural(brief.sleepDays, 'tracked day')}` : 'of sleep logged'}
          {' · '}{formatDuration(brief.averageStudyOnSleepDays)} {weekly ? 'average study on those days' : 'study'}
          {!weekly && brief.sleepThrough && ` · ${formatShortDate(brief.sleepThrough, {zone})}`}</p>}
      {brief.comparison ? <p>{formatDuration(brief.comparison.screen)} screen time · {formatDuration(brief.comparison.study)} study
        {weekly ? ` across the same ${plural(brief.comparison.days, 'tracked day')}`
          : ` · ${formatShortDate(brief.comparison.through, {zone})}`}</p> : <p>No screen time data for this period.</p>}
    </section>
    <ContextForChat brief={brief}/>
  </>;
}

function WeeklyReport({brief, zone}: {brief: Brief; zone: string}) {
  const nextWeek = shiftDay(brief.today, 7);
  const goal = useLifeStudyGoal(brief.today);
  return <>
    <p>{formatShortDate(brief.first, {zone})} – {formatShortDate(brief.today, {zone})}</p>
    <dl className="life-v8-card life-weekly-stats">
      <div><dt>Study time</dt><dd>{formatDuration(brief.logged)}</dd></div>
      <div><dt>Cards due</dt><dd>{brief.due}</dd></div>
      {goal.data && <div><dt>Study goal</dt><dd>{Math.round(goal.data.loggedMinutes / goal.data.goal.targetMinutes * 100)}%</dd></div>}
    </dl>
    <LifeStudyGoalSummary query={goal}/>
    <section className="life-v8-group" aria-labelledby="life-weekly-study">
      <h2 id="life-weekly-study">Study progress</h2>
      <div className="life-v8-card life-v8-group">
        <LifeWeekChart label="Study by day" days={brief.daily.map(({day, study}) => ({day, minutes: study}))}
          zone={zone} goal={lifeGoalLine(goal.data)}/>
        <details className="life-metric-table">
          <summary className="v8-control v8-action-button">See daily focus table</summary>
          <table>
            <caption className="v8-visually-hidden">Daily focus minutes</caption>
            <thead><tr><th scope="col">Date</th><th scope="col">Study</th></tr></thead>
            <tbody>{brief.daily.map(({day, study}) => <tr key={day}>
              <th scope="row">{formatShortDate(day, {zone})}</th><td>{formatDuration(study)}</td>
            </tr>)}</tbody>
          </table>
        </details>
      </div>
    </section>
    <section className="life-v8-group" aria-labelledby="life-weekly-calendar">
      <h2 id="life-weekly-calendar">Calendar</h2>
      {brief.calendar.length > 0 ? <>
        <ul className="life-v8-card-list life-v8-rows">{brief.calendar.slice(0, 7).map(block => <li key={block.id}>
          <ListRow title={block.title} subtitle={formatDateTime(block.startsAt, {zone})} leading={<CalendarDays/>}/>
        </li>)}</ul>
        <Link className="v8-control v8-action-button" to="/calendar">Open Calendar</Link>
      </> : <LifeEmpty title="No calendar blocks this week" action={{label: 'Open Calendar', to: '/calendar'}}/>}
    </section>
    <section className="life-v8-group" aria-labelledby="life-weekly-updates">
      <h2 id="life-weekly-updates">Life updates</h2>
      {brief.deliveries.length || brief.events.length ? <ul className="life-v8-card-list life-v8-rows">
        {brief.deliveries.slice(0, 3).map(row => <li key={row.id}>
          <ListRow title={row.title} subtitle={row.summary || undefined} leading={<Package/>} value={<LifeStatus icon={Package}>Delivery</LifeStatus>}/>
        </li>)}
        {brief.events.slice(0, 5).map(row => <li key={row.id}>
          <ListRow title={row.title} leading={<CalendarDays/>} subtitle={row.schedule_precision === 'unknown' ? 'Date to confirm'
            : row.schedule_precision === 'date' ? formatShortDate(row.schedule_date ?? row.occurred_at, {zone}) : formatDateTime(row.occurred_at, {zone})}
            value={<LifeStatus icon={Clock3}>{row.kind === 'seminar' ? 'Seminar' : 'Deadline'}</LifeStatus>}/>
        </li>)}
      </ul> : <LifeEmpty title="No deliveries, seminars or deadlines this week" action={{label: 'View activity', to: '/life'}}/>}
    </section>
    <section className="life-v8-group" aria-labelledby="life-weekly-phone">
      <h2 id="life-weekly-phone">Sleep and screen time</h2>
      {brief.averageSleep === null && !brief.comparison ? <LifeEmpty title="No phone totals this week"
        action={{label: 'Manage integrations', to: '/settings?section=integrations'}}/> : <div className="life-v8-card life-v8-group">
        {brief.averageSleep !== null && brief.averageStudyOnSleepDays !== null && <p>{formatDuration(brief.averageSleep)} average sleep across {plural(brief.sleepDays, 'tracked day')}
          {' · '}{formatDuration(brief.averageStudyOnSleepDays)} average study on those days</p>}
        {brief.comparison && <p>{formatDuration(brief.comparison.screen)} screen time · {formatDuration(brief.comparison.study)} study across the same {plural(brief.comparison.days, 'tracked day')}</p>}
      </div>}
    </section>
    <ContextForChat brief={brief} v8/>
    <Link className="v8-control v8-action-button v8-primary" to={`/calendar?view=week&date=${nextWeek}`}>Plan next week</Link>
  </>;
}

export function WeeklyBriefV8() {
  const result = useLifeBrief('weekly', true);
  const offline = useLifeOffline();
  return <div className="life-data-panel life-v8-panel life-brief" aria-label="Weekly report">
    {offline && <Banner kind="offline" detail={result.brief ? 'Showing your last loaded weekly review.' : 'Reconnect to load the weekly review.'}/>}
    {result.failed && !offline && <Banner kind="error" title="The weekly review could not be loaded" onRetry={result.reload}/>}
    {!result.failed && !offline && !result.brief && <Skeleton label="Loading weekly review"/>}
    {result.brief && <WeeklyReport brief={result.brief} zone={result.zone}/>}
  </div>;
}

export function BriefView({period}: {period: BriefPeriod}) {
  const result = useLifeBrief(period);
  return <div className="life-data-panel life-brief">
    {result.failed && <p role="alert">The Life brief could not be loaded. <Button onClick={result.reload}>Retry</Button></p>}
    {!result.failed && !result.brief && <p role="status">Loading Life brief…</p>}
    {result.brief && <BriefReport brief={result.brief} zone={result.zone}/>}
  </div>;
}

export function MorningBrief({onClose}: {onClose: () => void}) {
  return <Sheet open onClose={onClose} title="Morning brief"
    footer={<Link className="v7-button v7-secondary" to="/life/weekly" onClick={onClose}>Open weekly review</Link>}>
    <BriefView period="morning"/>
  </Sheet>;
}
