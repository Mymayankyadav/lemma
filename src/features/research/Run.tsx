import {useEffect, useId, useRef, useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Link, useNavigate} from 'react-router';
import {lineOn} from '../../ui/line/flag';
import {useSettings} from '../../data/hooks';
import {sourceLink} from './report';
import {Report} from './Report';
import {LemmaError} from '../../data/api';
import {Button} from '../../ui/v7/Controls';
import {readerEnabled} from '../reader/library/entry';
import {controlResearchRun, readResearchRun} from './api';
import {researchHref} from './links';
import {elapsedMinutes, depthLabel, runCanStop, runIsActive, runPhase, type ResearchControl, type ResearchSourceRow} from './model';

const researchPollMs = 8_000;

function Sources({sources}: {sources: ResearchSourceRow[]}) {
  return <section className="research-stack" aria-labelledby="research-sources">
    <h3 id="research-sources">Sources</h3>
    {sources.length ? <ul className="research-list">
      {sources.map(source => {
        const href = sourceLink(source);
        return <li className="research-card" key={source.id}>
          <p>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{source.title}</a> : source.title}</p>
          {source.status === 'read' && source.used_for && <p><strong>Used for</strong> {source.used_for}</p>}
          {source.status === 'skipped' && <p className="research-muted">Skipped</p>}
          {source.status === 'quarantined' && <p className="research-muted">Quarantined · Page tried to give Claude instructions</p>}
        </li>;
      })}
    </ul> : <p className="research-muted">No sources yet.</p>}
  </section>;
}

function LineReport(props:Omit<Parameters<typeof Report>[0],'zone'>) {
  const settings=useSettings();
  return <Report {...props} zone={settings.data?.timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone??'UTC'}/>;
}

export function ResearchRunView({id, scope}: {id: string; scope: readonly unknown[]}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const key = [...scope, 'run', id];
  const query = useQuery({queryKey: key, queryFn: ({signal}) => readResearchRun(id, signal), retry: false,
    refetchInterval: query => query.state.data && runCanStop(query.state.data.run) ? researchPollMs : false});
  const [now, setNow] = useState(Date.now);
  const [confirm, setConfirm] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  const deleteButtonId = useId();
  const run = query.data?.run;
  const active = !!run && runIsActive(run, now);
  const mutation = useMutation({
    mutationFn: (op: ResearchControl) => controlResearchRun(id, op),
    onSettled: async (_, error, op) => {
      if (!error && op === 'delete') {
        await client.cancelQueries({queryKey: key});
        client.setQueryData(key, null);
        if (mounted.current) void navigate(researchHref(), {replace: true});
      }
      if (!error || (error instanceof LemmaError && ['conflict', 'not_found'].includes(error.code))) {
        await client.invalidateQueries({queryKey: scope});
      }
    },
  });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { if (run?.id) heading.current?.focus(); }, [run?.id]);
  useEffect(() => {
    if (!active) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [active]);

  if (query.isPending) return <p role="status">{query.isPaused ? 'Connect to load this run.' : 'Loading research run…'}</p>;
  if (query.isError && !run) return <div className="research-card">
    <p role="alert">Could not load this research run.</p>
    <Button onClick={() => void query.refetch()}>Try again</Button>
  </div>;
  if (!run) return <p role="status">This research run is unavailable.</p>;

  if (lineOn() && run.report_md && run.reader_ref && !runCanStop(run)) {
    return <LineReport key={run.id} question={run.question} reader={run.reader_ref} markdown={run.report_md} sources={query.data?.sources??[]}/>;
  }

  return <article className="research-stack" aria-labelledby="research-question">
    <header className="research-card">
      <h2 id="research-question" ref={heading} tabIndex={-1}>{run.question}</h2>
      <dl className="research-budget">
        <div><dt>Phase</dt><dd role="status">{runPhase(run, now)}</dd></div>
        <div><dt>Depth</dt><dd>{depthLabel(run.depth)}</dd></div>
        <div><dt>Page budget</dt><dd>{run.pages_used} of {run.budget.pages} pages</dd></div>
        <div><dt>Time budget</dt><dd>{elapsedMinutes(run, now)} of {run.budget.minutes} min</dd></div>
      </dl>
      <progress aria-label="Research page budget used" value={run.pages_used} max={run.budget.pages}/>
      <div className="research-actions">
        {active && <Button disabled={mutation.isPending} onClick={() => mutation.mutate(run.state === 'paused' ? 'resume' : 'pause')}>
          {run.state === 'paused' ? 'Resume' : 'Pause'}
        </Button>}
        {runCanStop(run) && <Button disabled={mutation.isPending} onClick={() => mutation.mutate('stop')}>Stop</Button>}
        {!confirm && <Button id={deleteButtonId} variant="ghost" disabled={mutation.isPending} onClick={() => setConfirm(true)}>Delete run</Button>}
      </div>
      {confirm && <section className="research-confirm" aria-labelledby="research-delete-title">
        <h3 id="research-delete-title">Delete this run?</h3>
        <p>{run.reader_ref ? 'The saved report will stay in the Reader.' : 'This removes the run and its source list.'}</p>
        <div className="research-actions">
          <Button autoFocus disabled={mutation.isPending} onClick={() => {
            setConfirm(false);
            window.requestAnimationFrame(() => document.getElementById(deleteButtonId)?.focus());
          }}>Cancel</Button>
          <Button variant="danger" loading={mutation.isPending && mutation.variables === 'delete'} disabled={mutation.isPending}
            onClick={() => mutation.mutate('delete')}>Delete run</Button>
        </div>
      </section>}
      {mutation.isError && <p className="v7-error" role="alert">{mutation.error.message}</p>}
    </header>
    {run.reader_ref && <section className="research-card" aria-labelledby="research-report">
      <h3 id="research-report">Report</h3>
      {readerEnabled() ? <Link className="v7-button v7-primary" to={`/read/${encodeURIComponent(run.reader_ref)}`}>Open report in Reader</Link> :
        <Link to="/settings?section=advanced">Enable Reader to open the report</Link>}
    </section>}
    {run.sub_questions.length > 0 && <section className="research-card" aria-labelledby="research-plan">
      <h3 id="research-plan">Research plan</h3>
      <ul className="research-questions">{run.sub_questions.map((question, index) => <li key={index}>{question}</li>)}</ul>
    </section>}
    <Sources sources={query.data?.sources ?? []}/>
  </article>;
}
