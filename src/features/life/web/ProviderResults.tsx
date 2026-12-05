import {useQuery} from '@tanstack/react-query';
import {Link} from 'react-router';
import {liveClient} from '../../../data/live/client';
import {getMode} from '../../../data/mode';
import {Button} from '../../../ui/v7/components';
import {httpUrl} from './collections';

type WebResult = {id: string; title: string; summary: string; external_url: string; source_kind: string; source_label: string};
const fixture = [
  {id: 'paper', title: 'Notes on compact spaces', summary: 'A saved arXiv query result.', external_url: 'https://arxiv.org/abs/0000.01234', source_kind: 'arxiv', source_label: 'arXiv'},
  {id: 'video', title: 'Topology lecture series', summary: 'A public YouTube search result.', external_url: 'https://www.youtube.com/results?search_query=topology', source_kind: 'youtube', source_label: 'YouTube'},
];

export function ProviderResults() {
  const demo = getMode() === 'demo';
  const query = useQuery({
    queryKey: ['life-web-results', demo],
    queryFn: async () => {
      if (demo) return fixture;
      const {data, error} = await liveClient().from('life_activity_index_v')
        .select('id,title,summary,external_url,source_kind,source_label')
        .eq('kind', 'web').eq('dismissed', false).not('external_url', 'is', null)
        .in('source_kind', ['youtube', 'arxiv', 'github'])
        .order('occurred_at', {ascending: false}).order('id').limit(36);
      if (error) throw new Error('Web results could not be loaded.');
      return data as unknown as WebResult[];
    },
  });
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
