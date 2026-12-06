import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';
import {Button} from '../../../ui/v7/components';
import {decideMemoryProposal, listMemoryProposals, type MemoryProposal} from './memories';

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

export function MemoryProposals({demo}: {demo: boolean}) {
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
