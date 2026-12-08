import {useQuery} from '@tanstack/react-query';
import {BookOpen, Globe, GitFork, Play} from 'lucide-react';
import {Link} from 'react-router';
import {liveClient} from '../../../data/live/client';
import {getDemoProfile, getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {formatShortDate} from '../../../lib/format';
import {Button} from '../../../ui/v7/components';
import {Banner, ListRow, Skeleton} from '../../../ui/v8';
import {LifeWorkspaceLink} from '../links';
import {LifeEmpty} from '../LifeStates';
import {httpUrl} from './collections';

type WebResult = {id: string; title: string; summary: string; external_url: string; source_kind: string; source_label: string; occurred_at?: string};
const fixture: WebResult[] = [
  {id: 'paper', title: 'Notes on compact spaces', summary: 'A saved arXiv query result.', external_url: 'https://arxiv.org/abs/0000.01234', source_kind: 'arxiv', source_label: 'arXiv'},
  {id: 'video', title: 'Topology lecture series', summary: 'A public YouTube search result.', external_url: 'https://www.youtube.com/results?search_query=topology', source_kind: 'youtube', source_label: 'YouTube'},
];

export function ProviderResults({offline = false, term = '', onClear}: {offline?: boolean; term?: string; onClear?: () => void}) {
  const demo = getMode() === 'demo';
  const v8 = isFlagOn('v8Look');
  const query = useQuery({
    queryKey: ['life-web-results', demo],
    queryFn: async () => {
      if (demo) return v8 && getDemoProfile() === 'first-use' ? [] : fixture;
      let request = liveClient().from(v8 ? 'life_activity_triage_v' : 'life_activity_index_v')
        .select(v8 ? 'id,title,summary,external_url,source_kind,source_label,occurred_at' : 'id,title,summary,external_url,source_kind,source_label')
        .eq('kind', 'web');
      if (!v8) request = request.eq('dismissed', false);
      const {data, error} = await request.not('external_url', 'is', null)
        .in('source_kind', ['youtube', 'arxiv', 'github'])
        .order('occurred_at', {ascending: false}).order('id').limit(36);
      if (error) throw new Error('Web results could not be loaded.');
      return data as unknown as WebResult[];
    },
  });

  if (v8) {
    const rows = query.data?.filter(result => !term || `${result.title} ${result.source_label} ${result.summary}`.toLocaleLowerCase().includes(term));
    return <section className="life-v8-group" aria-labelledby="life-web-results-title">
      <h2 id="life-web-results-title">Recent web results</h2>
      {query.isPending && !offline && <Skeleton label="Loading web results" rows={2}/>}
      {query.isError && !offline && <Banner kind="error" title={query.error.message} onRetry={() => {void query.refetch();}}/>}
      {query.data?.length === 0 && <LifeEmpty title="No web results" detail="Connect a source to see its results here."
        action={{label: 'Manage integrations', to: '/settings?section=integrations'}}/>}
      {term && onClear && !!query.data?.length && rows?.length === 0 && <LifeEmpty title="No matching web results"
        action={{label: 'Clear search', onClick: onClear}}/>}
      {!!rows?.length && <ul className="life-v8-card-list life-v8-rows">{rows.map(result => {
        const Icon = result.source_kind === 'arxiv' ? BookOpen : result.source_kind === 'youtube' ? Play
          : result.source_kind === 'github' ? GitFork : Globe;
        const date = result.occurred_at && Number.isFinite(Date.parse(result.occurred_at)) ? formatShortDate(result.occurred_at) : undefined;
        const source = [result.source_label, date].filter(Boolean).join(' · ');
        return <li key={result.id}>
          <ListRow leading={<Icon/>} title={<LifeWorkspaceLink url={result.external_url}>{result.title}</LifeWorkspaceLink>}
            subtitle={source || undefined}/>
        </li>;
      })}</ul>}
    </section>;
  }

  return <section className="life-feed-group" aria-label="Web results">
    <h2>Web results</h2>
    {query.isPending && <p role="status">Loading web results…</p>}
    {query.isError && <p role="alert">{query.error.message} <Button onClick={() => void query.refetch()}>Retry</Button></p>}
    {query.data?.length === 0 && <p>Connect a source in <Link to="/settings?section=integrations">Integrations</Link> to see results here.</p>}
    {query.data && <ul className="life-data-list">{query.data.map(result => {
      const url = httpUrl(result.external_url);
      return <li key={result.id}>
        <small>{result.source_label}</small>
        <h3>{url ? <a href={url} target="_blank" rel="noreferrer">{result.title}</a> : result.title}</h3>
        {result.summary && <p>{result.summary}</p>}
      </li>;
    })}</ul>}
  </section>;
}
