import {useQuery} from '@tanstack/react-query';
import {Link} from 'react-router';
import {getMode} from '../../../data/mode';
import {Button} from '../../../ui/v7/components';
import {listWebActivity, type WebActivity} from './activity';
import {httpUrl} from './collections';

const fixture = [
  {id: 'paper', title: 'Notes on compact spaces', summary: 'A saved arXiv query result.', external_url: 'https://arxiv.org/abs/0000.01234', source_label: 'arXiv'},
  {id: 'video', title: 'Topology lecture series', summary: 'A public YouTube search result.', external_url: 'https://www.youtube.com/results?search_query=topology', source_label: 'YouTube'},
];

export function ProviderResults() {
  const demo = getMode() === 'demo';
  const query = useQuery<Omit<WebActivity, 'occurred_at'>[]>({
    queryKey: ['life-web-results', demo],
    queryFn: () => demo ? fixture : listWebActivity(36, {providerResultsOnly: true}),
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
