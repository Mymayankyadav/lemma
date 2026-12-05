import {useState} from 'react';
import {useMutation, useQuery} from '@tanstack/react-query';
import {Link} from 'react-router';
import {HubHeader} from '../../app/v7/PageHeaders';
import NotFoundV7 from '../../app/v7/NotFoundV7';
import {useOsNavigation} from '../../app/v7/osNavPreference';
import {liveClient} from '../../data/live/client';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {formatDateTime} from '../../lib/format';
import {Button} from '../../ui/v7/components';
import {CollectionList} from './web/Page';
import './web/life.css';

const destinations = [
  ['/insights', 'Progress'], ['/life', 'Life'], ['/life/memory', 'Memory'],
  ['/pad', 'Notebook'], ['/projects', 'Path files'], ['/settings?section=integrations', 'Integrations'],
  ['/settings?section=security', 'Security'],
] as const;

export function MorePage() {
  if (useOsNavigation() !== 'B') return <NotFoundV7/>;
  return <main id="main-content" className="v7-page">
    <HubHeader title="More"/>
    <nav className="life-data-panel life-data-links" aria-label="More destinations">
      {destinations.filter(([to]) => to !== '/pad' || isFlagOn('padLocal')).map(([to, label]) =>
        <Link key={to} to={to}>{label}</Link>)}
    </nav>
  </main>;
}

function BrowserSummary() {
  const [phoneHelp, setPhoneHelp] = useState(false);
  const demo = getMode() === 'demo';
  const sessions = useQuery({
    queryKey: ['life-browser-summary', demo],
    queryFn: async () => {
      if (demo) return [{id: 'example', mode: 'lookup', started_at: new Date().toISOString()}];
      const {data, error} = await liveClient().from('life_browser_sessions').select('id,mode,started_at')
        .order('started_at', {ascending: false}).limit(5);
      if (error) throw new Error('Recent browser activity could not be loaded.');
      return data;
    },
  });
  return <div className="life-data-panel">
    <CollectionList/>
    <h2>Recent AI activity</h2>
    {sessions.isPending && <p role="status">Loading browser activity…</p>}
    {sessions.isError && <p role="alert">{sessions.error.message}</p>}
    {sessions.data?.length === 0 && <p>No recent browser activity.</p>}
    {sessions.data && <ul>{sessions.data.map(session => <li key={session.id}>{session.mode} · {formatDateTime(session.started_at)}</li>)}</ul>}
    <Button aria-expanded={phoneHelp} onClick={() => setPhoneHelp(value => !value)}>Open on phone</Button>
    {phoneHelp && <p>Open Lemma Browser from your Android phone’s app launcher.</p>}
  </div>;
}

export function BrowserPage() {
  if (useOsNavigation() !== 'B') return <NotFoundV7/>;
  return <main id="main-content" className="v7-page">
    <HubHeader title="Browser"/>
    {isFlagOn('life') ? <BrowserSummary/> : <div className="life-data-panel">Open Lemma Browser from your Android phone’s app launcher.</div>}
  </main>;
}

export function SecuritySettings() {
  const demo = getMode() === 'demo';
  const clients = useQuery({
    queryKey: ['life-security-summary', demo],
    queryFn: async () => {
      if (demo) return [];
      const {data, error} = await liveClient().from('life_clients').select('id,label,status').order('label').limit(50);
      if (error) throw new Error('Connections could not be loaded.');
      return data;
    },
  });
  const stop = useMutation({mutationFn: async () => {
    if (demo) return;
    const {error} = await liveClient().rpc('life_stop_all');
    if (error) throw new Error('AI access could not be stopped.');
  }});
  return <section className="life-data-panel" aria-label="Life security">
    <h2>Chat connections</h2>
    {clients.isPending && <p role="status">Loading connections…</p>}
    {clients.isError && <p role="alert">{clients.error.message}</p>}
    {clients.data?.length === 0 && <p>No chat connections.</p>}
    {clients.data && <ul>{clients.data.map(client => <li key={client.id}>{client.label} · {client.status}</li>)}</ul>}
    <Button variant="danger" loading={stop.isPending} onClick={() => stop.mutate()}>Stop all AI access</Button>
    {stop.isSuccess && <p role="status">AI access stopped.</p>}
    {stop.isError && <p role="alert">{stop.error.message}</p>}
    <Link to="/settings?section=integrations">Manage integrations</Link>
  </section>;
}
