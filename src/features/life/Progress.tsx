import {useQuery} from '@tanstack/react-query';
import {ChevronRight, Clock, Moon, NotebookText, Smartphone} from 'lucide-react';
import {Link} from 'react-router';
import {HubHeader} from '../../app/v7/PageHeaders';
import NotFoundV7 from '../../app/v7/NotFoundV7';
import {useOsNavigation} from '../../app/v7/osNavPreference';
import {useSettings} from '../../data/hooks';
import {readDailyLife, type DailyLife} from '../../data/life/daily';
import {getMode} from '../../data/mode';
import {getStudyApi} from '../../data/study';
import {isFlagOn} from '../../flags';
import {formatDuration, formatShortDate, ownerZone} from '../../lib/format';
import {Button} from '../../ui/v7/components';
import {AppBar, Banner, Skeleton} from '../../ui/v8';
import {v12On} from '../../ui/v12/flag';
import {calendarRange, dayKey, savedSlices, shiftDay} from '../calendar/model';
import {ProgressTabs} from '../insights/v7/ProgressV7';
import {LifeEmpty, LifeStatus, useLifeOffline} from './LifeStates';
import {LifeWeekChart} from './WeekChart';
import {LifeStudyGoalSummary, lifeGoalLine, useLifeStudyGoal} from './StudyGoal';
import './web/life.css';
import './life-v8.css';

type MetricDay = DailyLife & {study: number};
const metrics = [
  {key: 'study', label: 'Study', icon: NotebookText},
  {key: 'sleep', label: 'Sleep', icon: Moon},
  {key: 'screen', label: 'Screen time', icon: Smartphone},
] as const;

function MetricCharts({days, zone, goal}: {days: MetricDay[]; zone: string; goal: ReturnType<typeof useLifeStudyGoal>}) {
  const phoneData = days.some(row => row.sleep !== null || row.screen !== null);
  return <>
    <p>{formatShortDate(days[0].day)} – {formatShortDate(days[days.length - 1].day)}</p>
    {!phoneData && <LifeEmpty title="No sleep or screen time recorded" detail="Phone integrations can share daily totals."
      action={{label: 'Manage phone integrations', to: '/settings?section=integrations'}}/>}
    <LifeStudyGoalSummary query={goal}/>
    <div className="life-metric-charts">
      {metrics.map(({key, label, icon}) => {
        const values = days.map(row => ({day: row.day, minutes: row[key]}));
        const measured = values.flatMap(point => point.minutes === null ? [] : [point.minutes]);
        if (!measured.length) return null;
        const average = measured.reduce((sum, value) => sum + value, 0) / measured.length;
        return <section key={key} className="life-v8-card life-metric-chart">
          <h3><LifeStatus icon={icon}>{label}</LifeStatus></h3>
          <p>{formatDuration(average)} average · {measured.length} of {days.length} days</p>
          <LifeWeekChart label={`${label} by day`} days={values} zone={zone}
            goal={key === 'study' ? lifeGoalLine(goal.data) : key === 'sleep' ? {minutes: 420, label: '7 h reference'} : undefined}/>
        </section>;
      })}
    </div>
    <details className="life-v8-card life-metric-table">
      <summary className="v8-control v8-action-button">See daily table</summary>
      <table>
        <caption className="v8-visually-hidden">Daily study, sleep and screen time</caption>
        <thead><tr><th scope="col">Date</th>{metrics.map(({key, label}) => <th key={key} scope="col">{label}</th>)}</tr></thead>
        <tbody>{days.map(row => <tr key={row.day}><th scope="row">{formatShortDate(row.day)}</th>
          {metrics.map(({key}) => <td key={key}>{row[key] === null ? <abbr title="No data">—</abbr> : formatDuration(row[key])}</td>)}
        </tr>)}</tbody>
      </table>
    </details>
  </>;
}

/** "3–9 November", or "28 October – 3 November" across a month. */
export function lifeRangeWords(first: string, last: string) {
  const parts = (key: string) => key.split('-').map(Number);
  const [y1, m1, d1] = parts(first), [y2, m2, d2] = parts(last);
  const month = (y: number, m: number) => new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {month: 'long', timeZone: 'UTC'});
  return y1 === y2 && m1 === m2 ? `${d1}–${d2} ${month(y2, m2)}` : `${d1} ${month(y1, m1)} – ${d2} ${month(y2, m2)}`;
}

const v12Columns = [{key: 'study', label: 'Study'}, {key: 'sleep', label: 'Sleep'}, {key: 'screen', label: 'Screen'}] as const;

/** V12 (frame life-progress): the week as a table, then Goals & habits; Data sources beside it from 900 px. */
function LifeMetricsV12({days, demo, today}: {days: MetricDay[]; demo: boolean; today: string}) {
  const pendingToday = days.some(row => row.day === today && (row.sleep === null || row.screen === null));
  return <div className="v12-split life-v12-split">
    <section className="v12-section life-v12-week" aria-labelledby="life-metric-heading">
      <div className="life-v12-head">
        <h2 id="life-metric-heading" className="v12-section-title">Sleep, screen time and study</h2>
        <p className="v12-support">{demo ? 'Example phone data · ' : ''}{lifeRangeWords(days[0].day, days[days.length - 1].day)}</p>
      </div>
      <div className="v12-table-card">
        <table className="v12-table">
          <caption className="v8-visually-hidden">Daily study, sleep and screen time</caption>
          <thead><tr><th scope="col">Day</th>{v12Columns.map(({key, label}) => <th key={key} scope="col">{label}</th>)}</tr></thead>
          <tbody>{days.map(row => <tr key={row.day}><th scope="row">{formatShortDate(row.day)}</th>
            {v12Columns.map(({key, label}) => <td key={key} data-label={label}>{row[key] === null
              ? (row.day === today ? 'Pending' : <abbr title="No data">—</abbr>) : formatDuration(row[key])}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <nav className="v12-entry-links" aria-label="Goals"><Link to="/goals">Goals &amp; habits</Link></nav>
    </section>
    <div className="v12-stack">
      <section className="v12-section" aria-labelledby="life-sources-heading">
        <h2 id="life-sources-heading" className="v12-section-title">Data sources</h2>
        <ul className="v12-rows">
          <li><Link className="v12-row" to="/settings?section=integrations">
            <span className="v12-icon-tile v12-small v12-quiet" aria-hidden="true"><Smartphone/></span>
            <span className="v12-row-copy"><span className="v12-row-title">Phone data settings</span>
              <span className="v12-row-sub">Daily totals and separate permission choices</span></span>
            <span className="v12-row-end" aria-hidden="true"><ChevronRight/></span></Link></li>
          <li><Link className="v12-row" to="/week">
            <span className="v12-row-copy"><span className="v12-row-title">Weekly review</span>
              <span className="v12-row-sub">See study and calendar together</span></span>
            <span className="v12-row-end" aria-hidden="true"><ChevronRight/></span></Link></li>
        </ul>
      </section>
      {pendingToday && <div className="v12-notice" role="note"><Clock aria-hidden="true"/>
        <div><strong>Data pending for today</strong><p>We use the date supplied by the phone. Pending days are shown with that status.</p></div></div>}
    </div>
  </div>;
}

function LifeMetrics() {
  const v8 = isFlagOn('v8Look');
  const offline = useLifeOffline();
  const zone = ownerZone(useSettings().data);
  const first = shiftDay(dayKey(new Date(), zone), -6);
  const demo = getMode() === 'demo';
  const goal = useLifeStudyGoal(first, v8);
  const query = useQuery({
    queryKey: ['life-progress', demo, first, zone],
    queryFn: async () => {
      const [daily, entries] = await Promise.all([
        readDailyLife(demo, first, 7), getStudyApi().listStudyEntries(calendarRange(first, zone, 7)),
      ]);
      return daily.map(row => ({
        ...row,
        study: savedSlices(entries, calendarRange(row.day, zone))
          .reduce((sum, slice) => sum + (Date.parse(slice.end) - Date.parse(slice.start)) / 60_000, 0),
      }));
    },
  });
  if (v8 && v12On()) return <>
    {offline && <Banner kind="offline" detail={query.data ? 'Showing your last loaded progress.' : 'Reconnect to load Life progress.'}/>}
    {query.isPending && !offline && <Skeleton label="Loading Life progress"/>}
    {query.isError && !offline && <Banner kind="error" title="Life progress could not be loaded" onRetry={() => {void query.refetch();}}/>}
    {query.data && (query.data.length > 0 ? <LifeMetricsV12 days={query.data} demo={demo} today={shiftDay(first, 6)}/>
      : <LifeEmpty title="No Life progress recorded" detail="Connect your phone to see daily totals."
        action={{label: 'Manage integrations', to: '/settings?section=integrations'}}/>)}
  </>;
  if (v8) return <section className="life-v8-group" aria-labelledby="life-metric-heading">
    <h2 id="life-metric-heading">Sleep, screen time and study</h2>
    {offline && <Banner kind="offline" detail={query.data ? 'Showing your last loaded progress.' : 'Reconnect to load Life progress.'}/>}
    {query.isPending && !offline && <Skeleton label="Loading Life progress"/>}
    {query.isError && !offline && <Banner kind="error" title="Life progress could not be loaded" onRetry={() => {void query.refetch();}}/>}
    {query.data && (query.data.length > 0 && (goal.data || query.data.some(row => row.study > 0 || row.sleep !== null || row.screen !== null))
      ? <MetricCharts days={query.data} zone={zone} goal={goal}/> : <LifeEmpty title="No Life progress recorded" detail="Connect your phone to see daily totals."
        action={{label: 'Manage integrations', to: '/settings?section=integrations'}}/>)}
  </section>;

  return <>
    <h2>Sleep, screen time and study</h2>
    {query.isPending && <p role="status">Loading Life progress…</p>}
    {query.isError && <p role="alert">Life progress could not be loaded. <Button onClick={() => void query.refetch()}>Retry</Button></p>}
    {query.data?.every(row => row.sleep === null && row.screen === null) &&
      <p>Daily sleep and screen time will appear after your phone shares them.</p>}
    {query.data && <ol className="life-data-list">{query.data.map(row => <li key={row.day}>
      <h3>{formatShortDate(row.day)}</h3>
      <p>Study · {formatDuration(row.study)}</p>
      {row.sleep !== null && <p>Sleep · {formatDuration(row.sleep)}</p>}
      {row.screen !== null && <p>Screen time · {formatDuration(row.screen)}</p>}
    </li>)}</ol>}
  </>;
}

export default function LifeProgress() {
  const navigation = useOsNavigation();
  if (!navigation) return <NotFoundV7/>;
  if (v12On()) return <main id="main-content" className="v7-page life-v8-page life-v12-progress">
    <AppBar className="life-v8-bar" title="Life"/>
    <ProgressTabs current="life"/>
    <div className="v12-body v12-wide">
      <header className="v12-page-head"><p className="v12-kicker">Progress</p><h2 className="v12-display">Life progress</h2></header>
      {isFlagOn('life') ? <LifeMetrics/> : <LifeEmpty title="Life is turned off on this device"
        action={{label: 'Open Beta settings', to: '/settings?section=advanced'}}/>}
    </div>
  </main>;
  if (isFlagOn('v8Look')) return <main id="main-content" className="v7-page life-v8-page">
    <AppBar className="life-v8-bar" title="Progress"/>
    <section className="life-data-panel life-v8-panel" aria-label="Life progress">
      <h2 className="life-v8-title">Life progress</h2>
      <ProgressTabs current="life"/>
      {isFlagOn('life') ? <LifeMetrics/> : <LifeEmpty title="Life is turned off on this device"
        action={{label: 'Open Beta settings', to: '/settings?section=advanced'}}/>}
    </section>
  </main>;
  return <main id="main-content" className="v7-page">
    <HubHeader title="Progress" titleFollowsTab={false}><ProgressTabs current="life"/></HubHeader>
    <section className="life-data-panel" aria-label="Life progress">
      {isFlagOn('life') ? <LifeMetrics/> : <p>Life metrics are available on Beta testing devices.</p>}
      <Link to="/insights">Progress overview</Link>
    </section>
  </main>;
}
