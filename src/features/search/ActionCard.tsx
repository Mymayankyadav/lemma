import {useEffect,useRef,useState, type ReactNode} from 'react';
import {getApi} from '../../data';
import {isFlagOn} from '../../flags';
import {getMode} from '../../data/mode';
import {authOwner} from '../../data/authBoundary';
import type {ProjectSummary} from '../../data/types';
import {recentSession, recentSessionForMountedView} from '../../ui/v7/recentScope';
import {Button} from '../../ui/v7/Controls';
import {LinkedFocus} from './LinkedFocus';
import {useActiveFocus} from '../../app/v7/focus';
import {actions, createActionRequest, unavailable, type ActionRequest, type LocalIntent, type Result} from './actionRegistry';
import type {SearchScope} from './types';

export type NavigateLocal = (to:string,title:string,subtitle?:string)=>void|Promise<void>;
type Proposal = {request:ActionRequest; result:Result};
type Read = {
  intent:LocalIntent|null; session:string; paths:readonly ProjectSummary[]|undefined;
  scope:SearchScope; attachmentRefs:readonly string[];
};
export function useLocalAction({intent,session,paths:allPaths,scope,attachmentRefs}:Read) {
  // A draft names no path, so a refreshed path list never replaces its request.
  const paths = intent?.kind === 'capture' ? undefined : allPaths;
  const revision = useRef(0);
  const [review,setReview] = useState(0);
  const [proposal,setProposal] = useState<(Proposal & {intent: LocalIntent})|null>(null);
  useEffect(()=>{
    const number = ++revision.current;
    // The restored owner can write a draft before the sign-in is confirmed. It reads nothing.
    const drafting = intent?.kind === 'capture' && session !== recentSessionForMountedView();
    if (!intent || (getMode() !== 'demo' && !authOwner() && !drafting) || session !== recentSession()) return;
    if (intent.kind !== 'capture' && !paths) return;
    let live = true;
    const current = () => ({session:recentSession(),revision:live ? revision.current : -1,scope});
    async function read() {
      if (!intent) return;
      const defaults = intent.kind === 'focus' && intent.minutes === undefined
        ? await getApi().getSettings().then(s=>s.focusDefaults?.focus_minutes,()=>undefined) : undefined;
      if (!live || current().session !== session) return;
      const request = createActionRequest(intent,{session,revision:number,scope,current},{
        paths:paths??[],read:slug=>getApi().getProject(slug),defaultMinutes:defaults,attachmentRefs,
      });
      const result = await request.resolve();
      // A name typed as ordinary text needs no refusal. Its results stay below.
      if (intent.kind === 'find' && !intent.explicit && result?.kind === 'Unavailable') return;
      if (result && request.current()) setProposal({request,result,intent});
    }
    void read();
    return ()=>{live=false;};
  },[intent,session,paths,scope,attachmentRefs,review]);
  if (!proposal || proposal.intent !== intent) return null;
  const reviewCapture = () => {
    if (proposal.request.expiredCapture()) setReview(value=>value+1);
  };
  // While a changed attachment list is checked, the draft and any open editor stay. The old request cannot save.
  return intent.kind === 'capture' || proposal.request.current() ? {...proposal,reviewCapture} : null;
}

export function ActionFrame({kind,title,subtitle,host,children}:{
  kind:'Best match'|'Suggested action'|'Quick capture'|'Workflow'; title:string; subtitle:string;
  host?:string; children:ReactNode;
}) {
  return <section className="bar-action-card v7-card" aria-label={[kind,title,subtitle].filter(Boolean).join('. ')}>
    <div className="bar-action-kicker"><span className="v7-eyebrow">{kind}</span>
      <span className="bar-origin">{host?'From '+host:'On device'}</span></div>
    <h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}{children}
  </section>;
}

/** The card, including all effectful buttons, stays outside the Search listbox. */
export function ActionCard({proposal,navigate,refused}:{
  proposal:Proposal; navigate:NavigateLocal; refused?:()=>void;
}) {
  const {request} = proposal;
  const [result,setResult] = useState(proposal.result);
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  async function choose(ref:string) {
    if (lock.current) return;
    lock.current=true;setBusy(true);
    try {
      const selected = await request.resolve(ref);
      if (request.current()) setResult(selected??unavailable('stale_target'));
    } finally {lock.current=false;setBusy(false);}
  }
  async function open(ref:string, path=false) {
    if (lock.current) return;
    lock.current=true;setBusy(true);
    try {
      const fresh = await request.activate(path?'openPath':'openCheckpoint',ref);
      if (!fresh) {
        const reason = await request.resolve(ref);
        setResult(reason??unavailable('stale_target'));
        if (reason?.kind === 'Unavailable') refused?.();
        return;
      }
      navigate(fresh.to,path?fresh.target.title:fresh.target.checkpoint!.title,fresh.target.title);
    } finally {lock.current=false;setBusy(false);}
  }
  if (result.kind === 'Clarify') return <section aria-label={result.prompt} className="bar-action-card v7-card">
    <h2>{result.prompt}</h2>
    {result.authorizedChoices.map(choice=><Button key={choice.candidateRef} disabled={busy}
      onClick={()=>void choose(choice.candidateRef)}>{choice.title} · {choice.subtitle}</Button>)}
  </section>;
  if (result.kind === 'Unavailable') {
    const refusedRef = request.refused(result);
    return <div className="bar-action-card" role="status">
      <p>{result.message}</p>{result.reasonCode==='offline'&&<Button onClick={()=>navigate('/focus','Timer only')}>Timer only</Button>}
      {refusedRef&&result.safeAlternatives.length>0&&<div className="bar-action-buttons">
        {result.safeAlternatives.map(id=><Button key={id} disabled={busy} onClick={()=>void open(refusedRef,id==='openPath')}>{actions[id].label}</Button>)}
      </div>}
    </div>;
  }
  if (result.kind !== 'Navigate' && result.kind !== 'Preview') return null;
  const ref = result.kind === 'Navigate' ? result.candidateRef : result.orderedActions[0].candidateRef;
  const target = request.target(ref);
  if (!target) return <p role="status">{unavailable('stale_target').message}</p>;
  const cp=target.checkpoint;
  if (result.kind==='Preview' && cp) {
    const minutes = result.orderedActions[0].minutes;
    return <ActionFrame kind="Suggested action" title={target.title} subtitle={cp.title}>
      <LinkedFocus request={request} candidate={ref} minutes={minutes} target={target} navigate={navigate}/>
    </ActionFrame>;
  }
  return <ActionFrame kind="Best match" title={target.title} subtitle={cp?.title??'Path'}>
    <div className="bar-action-buttons">
      {cp&&<Button disabled={busy} onClick={()=>void open(ref,true)}>Open path</Button>}
      <Button variant="primary" disabled={busy} data-action-open="true" onClick={()=>void open(ref,!cp)}>
        {cp?'Open checkpoint':'Open path'}
      </Button>
    </div>
  </ActionFrame>;
}

export function Now({navigate}: {navigate:NavigateLocal}) {
  const {entry}=useActiveFocus();
  const [run,setRun]=useState<{to:string; title:string; expires:number; session:string}>();
  const workflows=isFlagOn('workflows')&&getMode()==='live'&&!!authOwner();
  useEffect(()=>{
    if (!workflows || !navigator.onLine) return;
    let stopped=false;
    const session=recentSession();
    const active=()=>!stopped&&recentSession()===session&&isFlagOn('workflows');
    async function discover() {
      const [{listWorkflowTasks},{workflowStore}]=await Promise.all([
        import('../../workflows/hosts'),import('../../data/workflows'),
      ]);
      if (!active()) return;
      for (const task of await listWorkflowTasks()) {
        if (!active()) return;
        const expires=Date.parse(task.retention_until);
        if (expires<=Date.now()) continue;
        const runs=await workflowStore(task.task_ref).runs().catch(()=>[]);
        const current=runs.find(r=>!r.stale&&['running','needs_owner','pending','waiting','paused'].includes(r.state));
        if (current && active() && expires>Date.now()) {
          const to='/life?'+new URLSearchParams({section:'workflows',task:task.task_ref,run:current.run_id});
          setRun({to,title:task.title,expires,session});
          return;
        }
      }
    }
    void discover().catch(()=>undefined);
    return ()=>{stopped=true;};
  },[workflows]);
  const visible=run&&workflows&&run.session===recentSession()&&run.expires>Date.now();
  if (!entry&&!visible) return null;
  return <section aria-label="Now" className="bar-idle">
    <h3 className="lemma-bar-group-name">Now</h3>
    {entry&&<Button onClick={()=>navigate('/focus','Timer')}>Timer · {entry.intent}</Button>}
    {visible&&<Button onClick={()=>{
      if (isFlagOn('workflows')&&run.session===recentSession()&&run.expires>Date.now()) navigate(run.to,'Workflow');
    }}>Workflow · {run.title}</Button>}
  </section>;
}

export function Examples({paths,fill}:{paths:readonly ProjectSummary[];fill:(value:string)=>void}) {
  const latest=paths.filter(path=>!path.system&&!path.deletion&&path.status!=='archived')
    .sort((a,b)=>(b.lastActivityAt??'').localeCompare(a.lastActivityAt??''))[0];
  if (!latest) return null;
  return <section className="bar-idle" aria-label="Try a request">
    <h3 className="lemma-bar-group-name">Try a request</h3>
    <Button variant="ghost" onClick={()=>fill('Open '+latest.title)}>Open {latest.title}</Button>
    {latest.current&&<Button variant="ghost" onClick={()=>fill('Focus on '+latest.title)}>Focus on {latest.title}</Button>}
  </section>;
}
