import {useQuery} from '@tanstack/react-query';
import {Link} from 'react-router';
import {HubHeader} from '../../app/v7/PageHeaders';
import NotFoundV7 from '../../app/v7/NotFoundV7';
import {useOsNavigation} from '../../app/v7/osNavPreference';
import {useSettings} from '../../data/hooks';
import {readDailyLife} from '../../data/life/daily';
import {getMode} from '../../data/mode';
import {getStudyApi} from '../../data/study';
import {isFlagOn} from '../../flags';
import {formatDuration, formatShortDate, ownerZone} from '../../lib/format';
import {Button} from '../../ui/v7/components';
import {calendarRange, dayKey, savedSlices, shiftDay} from '../calendar/model';
import {ProgressTabs} from '../insights/v7/ProgressV7';
import './web/life.css';

function LifeMetrics() {
  const zone = ownerZone(useSettings().data);
  const first = shiftDay(dayKey(new Date(), zone), -6);
  const demo = getMode() === 'demo';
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
  return <main id="main-content" className="v7-page">
    <HubHeader title="Progress" titleFollowsTab={false}><ProgressTabs current="life"/></HubHeader>
    <section className="life-data-panel" aria-label="Life progress">
      {isFlagOn('life') ? <LifeMetrics/> : <p>Life metrics are available on Beta testing devices.</p>}
      <Link to="/insights">Progress overview</Link>
    </section>
  </main>;
}
