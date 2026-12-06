import {useState} from 'react';
import {Link} from 'react-router';
import {formatClock, formatDateTime, formatDuration, formatShortDate} from '../../../lib/format';
import {Button} from '../../../ui/v7/Controls';
import {Sheet} from '../../../ui/v7/Sheet';
import {useLifeBrief} from './read';
import {narrativePrompt, type Brief, type BriefPeriod} from './rules';
import '../web/life.css';
import './brief.css';

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function ContextForChat({brief}: {brief: Brief}) {
  const [expanded, setExpanded] = useState(false);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'error'>('idle');
  const prompt = narrativePrompt(brief);
  return <section className="life-feed-group">
    <Button aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>Write with a chat</Button>
    {expanded && <>
      <label htmlFor="life-brief-context">Prompt and Life context for your chat</label>
      <textarea id="life-brief-context" className="v7-input" readOnly rows={5} value={prompt}/>
      <Button onClick={async () => {
        try { await navigator.clipboard.writeText(prompt); setCopy('copied'); }
        catch { setCopy('error'); }
      }}>Copy prompt and context</Button>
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
