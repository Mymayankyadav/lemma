import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { authGeneration, authOwner } from '../../data/authBoundary';
import type { MoneyProposal, MoneySnapshot } from '../../data/money/contract';
import { Checkbox, Sheet } from '../../ui/v8';
import { Amount, MoneyError, MoneyLoading, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { categorisationPayload, readCategorisationProposal, type CategorisationEntry, type CategorisationPart } from './proposalEditor';

export function CategorisationProposalEditor({ proposal, snapshot, busy, stale, close, save }: {
  proposal: MoneyProposal; snapshot: MoneySnapshot; busy: boolean; stale: boolean; close: () => void;
  save: (payload: ReturnType<typeof categorisationPayload>, sourceHash: string) => void;
}) {
  const { hidden } = useMoneyPrivacy();
  const form = useRef<HTMLFormElement>(null);
  const nextPart = useRef(50);
  const [draft, setDraft] = useState<CategorisationEntry[] | null>(null);
  const [error, setError] = useState('');
  const read = useQuery({
    queryKey: ['money', authOwner(), authGeneration(), 'categorisation-proposal', proposal.id, proposal.version, proposal.snapshotHash],
    queryFn: () => readCategorisationProposal(proposal, snapshot), enabled: !hidden && !stale, retry: false,
  });
  const entries = draft ?? read.data?.entries ?? [];
  const disabled = hidden || busy || stale || read.isFetching || !read.data || !entries.some(entry => entry.included);

  function update(entryNo: number, edit: (entry: CategorisationEntry) => CategorisationEntry) {
    setError('');
    setDraft(previous => (previous ?? read.data?.entries ?? []).map(entry => entry.entryNo === entryNo ? edit(entry) : entry));
  }

  function updatePart(entryNo: number, id: number, change: Partial<Pick<CategorisationPart, 'categoryId' | 'amount'>>) {
    update(entryNo, entry => ({ ...entry, parts: entry.parts.map(part => part.id === id ? { ...part, ...change } : part) }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !read.data) return;
    try { save(categorisationPayload(entries, snapshot.categories), read.data.sourceHash); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Check the edited classifications.'); }
  }

  return <Sheet open title="Edit entry classifications" onClose={close} initialDetent="full"
    primary={{ label: 'Save', disabled, onClick: () => form.current?.requestSubmit() }}>
    {hidden && <ShowAmounts/>}
    {stale && <MoneyError>Money figures changed. Refresh before editing this proposal.</MoneyError>}
    {!hidden && !stale && read.isPending && <MoneyLoading/>}
    {!hidden && !stale && read.isError && <MoneyError retry={() => void read.refetch()}>
      {read.error instanceof Error ? read.error.message : 'Could not load the entry classifications.'}
    </MoneyError>}
    {!hidden && read.data && <form ref={form} className="money-review-editor" onSubmit={submit}>
      {entries.map(entry => <fieldset key={entry.entryNo} className="money-review-editor">
        <legend><PrivateText>{entry.title}</PrivateText></legend>
        <p>Entry total <Amount minor={-entry.splitTotal} signed detail/></p>
        <Checkbox label={`Include entry ${entry.entryNo}`} checked={entry.included}
          onChange={included => update(entry.entryNo, row => ({ ...row, included }))}/>
        {entry.included && entry.parts.map((part, index) => <fieldset key={part.id} className="money-review-editor">
          <legend>Part {index + 1}</legend>
          <label>Category<select required value={part.categoryId} onChange={event => updatePart(entry.entryNo, part.id, { categoryId: event.target.value })}>
            <option value="">Choose category</option>
            {snapshot.categories.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
          </select></label>
          <label>Amount (₹)<input required inputMode="decimal" value={part.amount}
            onChange={event => updatePart(entry.entryNo, part.id, { amount: event.target.value })}/></label>
          {part.noteText && <p><PrivateText>{part.noteText}</PrivateText></p>}
          {!!part.tags.length && <p><PrivateText>{part.tags.join(', ')}</PrivateText></p>}
          {entry.parts.length > 1 && !part.noteText && !part.tags.length && <button type="button" className="v8-control v8-action-button"
            onClick={() => update(entry.entryNo, row => ({ ...row, parts: row.parts.filter(value => value.id !== part.id) }))}>Remove part</button>}
        </fieldset>)}
        {entry.included && entry.parts.length < 50 && <button type="button" className="v8-control v8-action-button" onClick={() => {
          const part = { id: nextPart.current++, categoryId: '', amount: '', tags: [] };
          update(entry.entryNo, row => ({ ...row, parts: [...row.parts, part] }));
        }}>Add split</button>}
      </fieldset>)}
      {error && <MoneyError>{error}</MoneyError>}
    </form>}
  </Sheet>;
}
