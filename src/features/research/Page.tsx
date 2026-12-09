import {useEffect, useRef} from 'react';
import {useInfiniteQuery} from '@tanstack/react-query';
import {Link, Navigate, useLocation, useSearchParams} from 'react-router';
import {authGeneration, authOwner, authSignedOut} from '../../data/authBoundary';
import {getMode} from '../../data/mode';
import {Button} from '../../ui/v7/Controls';
import {recentSession} from '../../ui/v7/recentScope';
import {readerEnabled} from '../reader/library/entry';
import {readResearchRuns} from './api';
import {researchEnabled, researchHref, researchId} from './links';
import {researchDepths, runPhase} from './model';
import {ResearchRunView} from './Run';
import {StartResearch} from './StartResearch';
import './research.css';

const researchDate = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium'});

function RunList({scope}: {scope: readonly unknown[]}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const query = useInfiniteQuery({queryKey: [...scope, 'list'], queryFn: ({pageParam, signal}) => readResearchRuns(pageParam, signal),
    initialPageParam: null as Parameters<typeof readResearchRuns>[0], getNextPageParam: page => page.next,
    retry: false, refetchInterval: 8_000});
  const runs = query.data?.pages.flatMap(page => page.runs) ?? [];
  useEffect(() => { heading.current?.focus(); }, []);

  return <section className="research-stack" aria-labelledby="research-runs">
    <div className="research-list-heading">
      <h2 id="research-runs" ref={heading} tabIndex={-1}>Runs</h2>
      <Link className="v7-button v7-primary" to={researchHref({setup: true})}>New research</Link>
    </div>
    {query.isPending && <p role="status">{query.isPaused ? 'Connect to load research runs.' : 'Loading research runs…'}</p>}
    {query.isError && <div className="research-card">
      <p role="alert">Could not load research runs.</p>
      <Button onClick={() => void query.refetch()}>Try again</Button>
    </div>}
    {query.isSuccess && !runs.length && <p className="research-muted">No research runs yet.</p>}
    {runs.length > 0 && <ul className="research-list">
      {runs.map(run => <li key={run.id}>
        <Link className="research-card research-run-row" to={researchHref({runId: run.id})}>
          <strong>{run.question}</strong>
          <span>{runPhase(run)} · {researchDepths[run.depth].label} · {run.pages_used} of {run.budget.pages} pages</span>
          <time dateTime={run.created_at}>{researchDate.format(new Date(run.created_at))}</time>
        </Link>
      </li>)}
    </ul>}
    {query.hasNextPage && <Button loading={query.isFetchingNextPage} disabled={query.isFetching}
      onClick={() => void query.fetchNextPage()}>Load more runs</Button>}
  </section>;
}

export default function ResearchPage() {
  const [params] = useSearchParams();
  const location = useLocation();
  if (!researchEnabled()) return <Navigate to="/read" replace/>;
  const selected = params.get('run');
  const setup = params.get('new') === '1';
  const state = location.state;
  const question = state?.researchSession === recentSession() && typeof state.question === 'string' ?
    state.question.slice(0, 1000) : '';
  const scope = ['research-runs', authOwner(), authGeneration()] as const;
  const available = getMode() === 'live' && !authSignedOut();

  return <main id="main-content" className="v7-page research-page" aria-labelledby="research-title">
    <nav className="research-actions" aria-label="Breadcrumb">
      <Link to="/life">Life</Link>
      <Link to={researchHref()} aria-current={!selected && !setup ? 'page' : undefined}>Research</Link>
      {readerEnabled() && <Link className="research-library-link" to="/read">Library</Link>}
    </nav>
    <h1 id="research-title">Research</h1>
    {!available ? <div className="research-card"><p>Sign in to Lemma to start and manage research runs.</p><Link to="/sign-in">Sign in</Link></div> :
      selected !== null ? researchId.test(selected) ? <ResearchRunView key={selected} id={selected} scope={scope}/> :
        <p role="status">This research run is unavailable.</p> :
        setup ? <StartResearch key={location.key} initialQuestion={question}/> : <RunList scope={scope}/>}
  </main>;
}
