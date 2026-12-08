import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Bookmark, Check, Pencil} from 'lucide-react';
import {useRef, useState} from 'react';
import {authGeneration} from '../../../data/authBoundary';
import {isFlagOn} from '../../../flags';
import {Button} from '../../../ui/v7/components';
import {Banner, IconButton, Skeleton, useSnackbar, useUndo} from '../../../ui/v8';
import {LifeEmpty, LifeStatus} from '../LifeStates';
import {LifeWorkspaceLink} from '../links';
import {MemoryEditor} from './Editor';
import {applyMemoryProposal, decideMemoryProposal, listMemoryProposals, proposalText, undoMemoryProposal,
  type Category, type MemoryProposal, type MemoryProposalEdit} from './memories';

function ProposalBody({proposal, busy, decide}: {
  proposal: MemoryProposal; busy: boolean;
  decide: (keep: boolean, edit?: {title: string; body: string}) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(proposal.title.slice(0, 160));
  const text = typeof proposal.payload.body === 'string' ? proposal.payload.body : proposal.title;
  const [body, setBody] = useState(text.slice(0, 8000));
  if (editing) return <form onSubmit={event => {
    event.preventDefault();
    decide(true, {title: title.trim(), body: body.trim()});
  }}>
    <label>Title <input className="v7-input" required maxLength={160} value={title} onChange={event => setTitle(event.target.value)}/></label>
    <label>Memory <textarea className="v7-input" required maxLength={8000} value={body} onChange={event => setBody(event.target.value)}/></label>
    <div className="life-controls">
      <Button type="submit" disabled={busy || !title.trim() || !body.trim()}>Keep edited memory</Button>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
    </div>
  </form>;
  return <>
    <p>{text}</p>
    <div className="life-controls">
      <Button disabled={busy} onClick={() => decide(true)}>Keep</Button>
      <Button variant="secondary" disabled={busy} onClick={() => setEditing(true)}>Edit</Button>
      <Button variant="ghost" disabled={busy} onClick={() => decide(false)}>Not me</Button>
    </div>
  </>;
}

function LegacyMemoryProposals({demo}: {demo: boolean}) {
  const cache = useQueryClient();
  const key = ['life-memory-proposals', demo] as const;
  const proposals = useQuery({queryKey: key, queryFn: () => listMemoryProposals(demo)});
  const action = useMutation({
    mutationFn: ({proposal, keep, edit}: {proposal: MemoryProposal; keep: boolean; edit?: {title: string; body: string}}) =>
      decideMemoryProposal(demo, proposal, keep, edit),
    onSuccess: async () => {
      await Promise.all([
        cache.invalidateQueries({queryKey: key}),
        cache.invalidateQueries({queryKey: ['life-memories', demo]}),
        cache.invalidateQueries({queryKey: ['life-needs-review', demo]}),
      ]);
    },
  });
  return <>
    {proposals.isError && <p role="alert">Memory proposals could not be loaded.{' '}
      <Button onClick={() => void proposals.refetch()}>Retry</Button></p>}
    {action.isError && <p role="alert">{action.error.message}</p>}
    {!!proposals.data?.length && <ul className="life-data-list" aria-label="Memory proposals">
      {proposals.data.map(proposal => <li key={proposal.id}>
        <small>{proposal.payload.source === 'From browsing' ? 'From browsing' : 'Suggested memory'}</small>
        <h2>{proposal.title}</h2>
        <ProposalBody proposal={proposal} busy={action.isPending} decide={(keep, edit) => action.mutate({proposal, keep, edit})}/>
      </li>)}
    </ul>}
  </>;
}

type ProposalProps = {demo: boolean; offline: boolean; categories: Category[]; onCreate: () => void};

export function MemoryProposals(props: ProposalProps) {
  return isFlagOn('v8Look') ? <MemorySuggestions {...props}/> : <LegacyMemoryProposals demo={props.demo}/>;
}

function MemorySuggestions({demo, offline, categories, onCreate}: ProposalProps) {
  const cache = useQueryClient();
  const runUndo = useUndo();
  const snackbar = useSnackbar();
  const key = ['life-memory-proposals', demo] as const;
  const proposals = useQuery({queryKey: key, queryFn: () => listMemoryProposals(demo)});
  const [editor, setEditor] = useState<{proposal: MemoryProposal; trigger: HTMLElement} | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  function decide(proposal: MemoryProposal, keep: boolean, edit?: MemoryProposalEdit) {
    if (inFlight.current || (!demo && offline)) return;
    setEditor(null);
    const operation = crypto.randomUUID();
    const scope = authGeneration();
    const current = () => demo || authGeneration() === scope;
    const index = proposals.data?.findIndex(item => item.id === proposal.id) ?? 0;

    async function commit(undo: boolean) {
      if (!current()) return;
      inFlight.current = true;
      setBusy(true);
      if (!undo) setPending(proposal.id);
      try {
        if (undo) await undoMemoryProposal(demo, proposal.id, operation);
        else await applyMemoryProposal(demo, proposal, operation, keep, edit);
        if (!current()) return;
        await cache.cancelQueries({queryKey: key});
        if (!current()) return;
        cache.setQueryData<MemoryProposal[]>(key, previous => {
          const rows = previous?.filter(row => row.id !== proposal.id) ?? [];
          if (undo) rows.splice(Math.max(0, index), 0, proposal);
          return rows;
        });
        void cache.invalidateQueries({queryKey: key});
        void cache.invalidateQueries({queryKey: ['life-memories', demo]});
        void cache.invalidateQueries({queryKey: ['life-needs-review', demo]});
      } finally {
        inFlight.current = false;
        setBusy(false);
        setPending(null);
      }
    }

    runUndo({message: keep ? 'Memory kept' : 'Suggestion dismissed', apply: () => commit(false), revert: () => commit(true),
      onError: error => {
        if (current()) snackbar.show({message: error instanceof Error ? error.message : 'Memory could not be updated.'});
      }});
    heading.current?.focus({preventScroll: true});
  }

  const disabled = busy || (!demo && offline);
  const rows = proposals.data?.filter(proposal => proposal.id !== pending);
  return <section className="life-v8-group" aria-labelledby="life-memory-suggestions">
    <h2 id="life-memory-suggestions" tabIndex={-1} ref={heading}>Suggestions</h2>
    {proposals.isPending && !offline && <Skeleton label="Loading memory suggestions" rows={1}/>}
    {proposals.isError && !offline && <Banner kind="error" title="Memory suggestions could not be loaded"
      onRetry={() => {void proposals.refetch();}}/>}
    {rows?.length === 0 && !busy && <LifeEmpty title="No suggestions waiting"
      action={offline ? {label: 'View activity', to: '/life'} : {label: 'Add a memory', onClick: onCreate}}/>}
    {rows && rows.length > 0 && <ul className="life-v8-card-list" aria-label="Memory suggestions">
      {rows.map(proposal => <li key={proposal.id} className="life-v8-card life-memory-suggestion">
        <LifeStatus icon={Bookmark}>{proposal.payload.source === 'From browsing' ? 'From browsing' : 'Suggested memory'}</LifeStatus>
        <h3>{proposal.title}</h3>
        <p className="life-data-copy">{proposalText(proposal)}</p>
        {typeof proposal.payload.source_url === 'string' && <LifeWorkspaceLink url={proposal.payload.source_url}>Source</LifeWorkspaceLink>}
        <div className="life-controls">
          <button type="button" className="v8-control v8-action-button v8-primary" disabled={disabled}
            onClick={() => decide(proposal, true)}><Check size={18} aria-hidden="true"/>Keep memory</button>
          <IconButton label="Edit" disabled={disabled} onClick={event => setEditor({proposal, trigger: event.currentTarget})}><Pencil/></IconButton>
          <button type="button" className="v8-control v8-action-button" disabled={disabled}
            onClick={() => decide(proposal, false)}>Dismiss</button>
        </div>
      </li>)}
    </ul>}
    {editor && <MemoryEditor key={editor.proposal.id} heading="Edit memory suggestion" action="Keep edited memory"
      initial={{title: editor.proposal.title, body: proposalText(editor.proposal), categoryId: null}} categories={categories} disabled={disabled}
      onClose={() => setEditor(null)} onSave={edit => decide(editor.proposal, true, edit)}
      returnTarget={() => editor.trigger.isConnected ? editor.trigger : heading.current}/>}
  </section>;
}
