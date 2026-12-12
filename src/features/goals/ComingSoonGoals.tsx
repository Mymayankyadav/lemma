import {ChevronRight, Plus} from 'lucide-react';
import {Link, useNavigate} from 'react-router';
import {AppBar} from '../../ui/v8';
import '../../ui/v12/body.css';

/** The days of the week that holds `today`, Monday first. */
export function weekOf(today: Date): Date[] {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  return Array.from({length: 7}, (_, index) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + index));
}

const short = (day: Date, options: Intl.DateTimeFormatOptions) => day.toLocaleDateString('en-US', options);

const sampleGoals = [
  {title: 'Return to the proof', line: 'Focus time · Mon · Wed · Fri', target: '20 min'},
  {title: 'Batch my inbox', line: 'Email batches · Tue · Thu', target: 'Up to 1 batch'},
  {title: 'Keep a reading window clear', line: 'Site-free windows · Sat', target: '1 window'},
  {title: 'Finish Real Analysis', line: 'Course completions · Thu', target: '1 course'},
];

/** V12 · VP21 (Q5, Q16): Goals and habits, drawn as the frame v92-goals-overview shows it, but not built yet: a
 *  preview with no data and no writes. Every control is shown and disabled; the page says it is coming soon. */
export default function ComingSoonGoals({today = new Date()}: {today?: Date}) {
  const navigate = useNavigate();
  const week = weekOf(today);
  const todayKey = today.toDateString();
  return <main id="main-content" className="v7-page v12-coming-soon-page" aria-label="Goals and habits">
    <AppBar tier="detail" title="Goals and habits" eyebrow="Progress" onBack={() => { void navigate('/insights'); }}
      actions={[{label: 'Create a goal', icon: <Plus/>, onClick: () => {}, disabled: true}]}/>
    <div className="v12-body v12-wide">
      <header className="v12-coming-soon-head">
        <p className="v12-coming-soon" role="status"><span className="v12-pill v12-accent">Coming soon</span>
          Goals and habits are a preview. Nothing here is saved yet.</p>
        <button type="button" className="v12-btn v12-secondary" disabled>New goal</button>
      </header>
      <div className="v12-goals-spread">
        <section className="v12-card v12-edge v12-soft v12-practice" aria-label="Today’s practice">
          <p className="v12-practice-top"><span>Today’s practice</span><span>{short(today, {weekday: 'short', month: 'short', day: 'numeric'})}</span></p>
          <h2 className="v12-display v12-practice-title">Batch my inbox</h2>
          <p className="v12-support">Up to 1 batch per planned day</p>
          <p className="v12-practice-state">Planned today</p>
          <div className="v12-actions-row">
            <button type="button" className="v12-btn v12-primary" disabled>Log practice</button>
            <button type="button" className="v12-link-button" disabled>View goal</button>
          </div>
          <button type="button" className="v12-link-button v12-practice-change" disabled>Change practice</button>
        </section>
        <section className="v12-card v12-week" aria-labelledby="goals-week-title">
          <p className="v12-meta">{short(week[0], {month: 'short', day: 'numeric'})} – {short(week[6], {month: 'short', day: 'numeric'})}</p>
          <h2 id="goals-week-title" className="v12-display v12-week-title">This week</h2>
          <p className="v12-support">No planned days yet</p>
          <ol className="v12-week-days" aria-label="Choose a day in this week">{week.map(day => {
            const current = day.toDateString() === todayKey;
            return <li key={day.toISOString()}><button type="button" className="v12-week-day" disabled aria-current={current ? 'date' : undefined}
              aria-label={`${short(day, {weekday: 'short', month: 'short', day: 'numeric'})} · Unscheduled`}>
              <span>{short(day, {weekday: 'short'}).slice(0, 2)}</span><strong>{day.getDate()}</strong></button></li>;
          })}</ol>
          <div className="v12-week-inspector">
            <div><strong>{short(today, {weekday: 'short', month: 'short', day: 'numeric'})}</strong><p className="v12-support">No check-in recorded</p></div>
            <button type="button" className="v12-link-button" disabled>Log this day</button>
          </div>
          <button type="button" className="v12-link-button" disabled>Set a weekly goal</button>
        </section>
      </div>
      <section className="v12-section" aria-labelledby="goals-list-title">
        <h2 id="goals-list-title" className="v12-section-title">Your goals</h2>
        <ul className="v12-rows v12-goal-rows">{sampleGoals.map(goal => <li key={goal.title}>
          <button type="button" className="v12-row" disabled>
            <span className="v12-row-copy"><span className="v12-row-title">{goal.title}</span><span className="v12-row-sub">{goal.line}</span></span>
            <span className="v12-row-end">{goal.target}<ChevronRight aria-hidden="true"/></span>
          </button></li>)}</ul>
      </section>
      <Link className="v12-link-button v12-coming-soon-more" to="/insights">Analytics overview</Link>
      <p className="v12-meta">Goals and habits are coming soon. Nothing you see here is recorded.</p>
    </div>
  </main>;
}
