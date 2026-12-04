import { FileCheck2, Layers, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneySnapshot } from '../../data/money/contract';
import type { MoneyReviewItem } from '../../data/money/review';
import { makeMoneyCommand, minor } from '../../data/money/value';
import { Button, Field, Sheet } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneyRow, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';
import { indiaToday, maskMoney, moneyDate, parseRupees } from './format';

export function useInsightReview(snapshot: MoneySnapshot) {
  return useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'review-deck'],
    queryFn: () => getMoneyApi().reviewQueue?.() ?? Promise.resolve([]), retry: false, enabled: snapshot.mode === 'live' });
}

function getCount(value: unknown) {
  try { return value == null ? null : minor(value); } catch { return null; }
}
const text = (value: unknown) => typeof value === 'string' ? value : '';
const titles: Record<MoneyReviewItem['kind'], string> = {
  match_uncertain: 'Same payment?', category_uncertain: 'Review this entry', duplicate_suspect: 'Possible duplicate charge',
  series_confirm: 'Looks recurring', reconcile_difference: 'Review reconciliation',
};
function tomorrow() {
  return new Date(Date.parse(indiaToday()) + 86_400_000).toISOString().slice(0, 10);
}

function InsightCard({ item, snapshot, Done }: { item: MoneyReviewItem; snapshot: MoneySnapshot; Done: (id: string) => void }) {
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction();
  const online = useOnline();
  const [explanations, setExplanations] = useState([0]);
  const nextLine = useRef(1);
  const differenceMinor = getCount(item.meta.differenceMinor);
  const [prompt, setPrompt] = useState<{ operation: 'accept' | 'dismiss' | 'snooze'; label: string; patch: Record<string, unknown> } | null>(null);
  const sourceEntry = snapshot.entries.find(entry => entry.id === item.refId);
  const sourceObservation = snapshot.evidence.find(evidence => evidence.id === item.refId);
  const matchedId = text(item.meta.entryId) || text(item.meta.targetEntryId);
  const suggested = text(item.meta.categoryId) || text(item.meta.suggestedCategoryId);
  const series = item.meta.series && typeof item.meta.series === 'object' ? item.meta.series as Record<string, unknown> : {};
  const cadences = ['weekly', 'monthly', 'yearly'];
  const refIds = item.kind === 'match_uncertain' ? (matchedId ? [matchedId] : []) :
    item.kind === 'duplicate_suspect' && Array.isArray(item.meta.entryIds) ? item.meta.entryIds.filter(id => typeof id === 'string').slice(0, 5) : sourceEntry ? [sourceEntry.id] : [];
  const canAccept = !item.watermark || item.watermark === snapshot.watermark;
  const trigger = (operation: NonNullable<typeof prompt>['operation'], label: string, patch: Record<string, unknown> = {}) => {
    action.setError(null); setPrompt({ operation, label, patch });
  };
  async function record() {
    if (!prompt || !online) return;
    const { label, operation, patch } = prompt;
    const receipt = await action.doCommand(makeMoneyCommand('money_review_items', operation, patch, item.id, item.version), { label });
    if (receipt) { setPrompt(null); Done(item.id); }
  }
  function choose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    if (item.kind === 'category_uncertain') {
      const categoryId = formText(fields, 'categoryId');
      if (snapshot.categories.some(row => row.id === categoryId)) trigger('accept', 'Category confirmed', { categoryId });
    } else if (item.kind === 'series_confirm') {
      const cadence = formText(fields, 'cadence');
      if (cadences.includes(cadence)) trigger('accept', 'Recurring series confirmed', { cadence });
    } else if (item.kind === 'reconcile_difference') {
      const items = explanations.map(id => ({ label: formText(fields, `explanation-${id}`), amountMinor: parseRupees(formText(fields, `difference-${id}`)) }));
      const total = items.reduce((sum, row) => sum + (row.amountMinor ?? 0), 0);
      if (items.some(row => !row.label || row.amountMinor == null) || !Number.isSafeInteger(total) || total !== differenceMinor) {
        action.setError('Enter reasons and signed amounts that add up to the displayed difference.'); return;
      }
      trigger('accept', 'Reconciliation explanation saved', { items });
    }
  }
  return <article className="v7-card money-stack">
    <h2 className="money-proof-headline">{titles[item.kind]}</h2>
    <div className="money-list"><MoneyRow leading={<TriangleAlert/>} title={<PrivateText>{item.label}</PrivateText>} meta={<PrivateText>{item.detail}</PrivateText>}/>
      {sourceObservation && <MoneyRow leading={<FileCheck2/>} title={<PrivateText>{sourceObservation.label}</PrivateText>}
        meta={moneyDate(sourceObservation.asOf)} trailing={<Grade grade={sourceObservation.grade} asOf={sourceObservation.asOf}/>}/>}
      {refIds.map(id => {
        const entry = snapshot.entries.find(row => row.id === id);
        return <MoneyRow key={id} leading={<Layers/>} title={<PrivateText>{entry?.merchantText || 'Open ledger entry'}</PrivateText>}
          meta={entry?.valueOn ? moneyDate(entry.valueOn) : undefined} trailing={entry ? <><Amount minor={entry.amountMinor} signed/><Grade grade={entry.grade}/></> : undefined}
          to={`/money/spend/e/${id}`}/>;
      })}
      {item.kind === 'series_confirm' && Object.keys(series).length > 0 && <MoneyRow title={<PrivateText>{text(series.label)}</PrivateText>}
        meta={series.nextOn ? moneyDate(String(series.nextOn)) : undefined} trailing={<Amount minor={getCount(series.amountMinor)}/>}/>}
      {item.kind === 'reconcile_difference' && <MoneyRow title="Unexplained difference" trailing={<Amount minor={differenceMinor} signed/>}/>}
      {item.meta.previousMinor != null && item.meta.newMinor != null && <MoneyRow title="Recent amount change"
        trailing={<><Amount minor={getCount(item.meta.previousMinor)}/> to <Amount minor={getCount(item.meta.newMinor)}/></>}/>}
    </div>
    {!canAccept && <p className="money-meta">The ledger changed. A refreshed suggestion is needed before applying a change.</p>}
    {(item.kind === 'category_uncertain' || item.kind === 'series_confirm') && <form className="money-form" onSubmit={choose}>
      {item.kind === 'category_uncertain' ? <SelectField name="categoryId" label="Category" defaultValue={suggested} required><option value="">Choose category</option>
        {snapshot.categories.filter(row => !sourceEntry || !row.kind || row.kind === (sourceEntry.kind === 'income' ? 'income' : 'expense')).map(row => <option key={row.id} value={row.id}>{hidden ? maskMoney(row.label) : row.label}</option>)}
      </SelectField> : <SelectField name="cadence" label="Recurrence" defaultValue={text(series.cadence)} required><option value="">Choose recurrence</option>
        {cadences.map(cadence => <option key={cadence} value={cadence}>{cadence[0].toUpperCase() + cadence.slice(1)}</option>)}</SelectField>}
      <Button type="submit" variant="primary" disabled={hidden || !canAccept || !online || action.busy}>{item.kind === 'category_uncertain' ? 'Review category' : 'Review recurrence'}</Button>
    </form>}
    {item.kind === 'reconcile_difference' && differenceMinor != null && canAccept && !hidden &&
      <form className="money-form" onSubmit={choose}>{explanations.map(id => <div key={id} className="money-form-columns">
        <Field name={`explanation-${id}`} label="Reason for difference" maxLength={120} required/>
        <Field name={`difference-${id}`} label="Signed amount (₹)" inputMode="decimal" required/>
        {explanations.length > 1 && <Button variant="ghost" onClick={() => setExplanations(old => old.filter(value => value !== id))}>Remove reason</Button>}
      </div>)}
        <Button disabled={explanations.length >= 20} onClick={() => { const id = nextLine.current++; setExplanations(old => [...old, id]); }}>Add reason</Button>
        <Button type="submit" variant="primary" disabled={!online || action.busy}>Review explanations</Button>
      </form>}
    {action.error && !prompt && <MoneyError>{action.error}</MoneyError>}
    <div className="money-actions">
      {item.kind === 'match_uncertain' && !!matchedId && <Button variant="primary" disabled={hidden || !canAccept || !online || action.busy}
        onClick={() => trigger('accept', 'Evidence linked', { entryId: matchedId })}>Same payment</Button>}
      {item.kind === 'reconcile_difference' && <MoneyLink to={typeof item.meta.batchId === 'string' ? `/money/import/${item.meta.batchId}` : '/money/import'}>Open statement proof</MoneyLink>}
      <Button disabled={!online || action.busy} onClick={() => trigger('snooze', 'Review moved to tomorrow', { dueOn: tomorrow() })}>Later</Button>
      <Button variant="ghost" disabled={!online || action.busy} onClick={() => trigger('dismiss', 'Suggestion dismissed')}>{item.kind === 'match_uncertain' ? 'Not the same' : 'Dismiss suggestion'}</Button>
    </div>
    {prompt && <Sheet open title={prompt.operation === 'accept' ? 'Apply this evidence?' : prompt.operation === 'dismiss' ? 'Dismiss this suggestion?' : 'Review tomorrow?'}
      onClose={() => { if (!action.busy) setPrompt(null); }} className="money-sheet">
      <div className="money-stack"><p><PrivateText>{item.label}</PrivateText></p>
        <p className="money-meta">{prompt.operation === 'accept'
          ? item.kind === 'match_uncertain' ? 'This links evidence to the displayed ledger entry.' : item.kind === 'series_confirm' ? 'This adds a recurring series using the displayed amount and date.' :
            item.kind === 'reconcile_difference' ? 'The explanations will be recorded alongside the statement proof.' : 'This applies the selected category.'
          : 'Your existing ledger entries stay in place.'}</p>
        {item.kind === 'reconcile_difference' && prompt.operation === 'accept' && Array.isArray(prompt.patch.items) &&
          <div className="money-list">{(prompt.patch.items as { label: string; amountMinor: number }[]).map((row, index) =>
            <MoneyRow key={index} title={<PrivateText>{row.label}</PrivateText>} trailing={<Amount minor={row.amountMinor} signed detail/>}/>)}</div>}
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button onClick={() => setPrompt(null)}>Back</Button><Button variant="primary" loading={action.busy} onClick={() => void record()}>
          {prompt.operation === 'accept' ? 'Apply' : prompt.operation === 'dismiss' ? 'Dismiss' : 'Review tomorrow'}</Button></div>
      </div>
    </Sheet>}
  </article>;
}

export function InsightReview({ snapshot, read }: { snapshot: MoneySnapshot; read: ReturnType<typeof useInsightReview> }) {
  const initial = useRef<string[] | null>(null);
  const [handled, setHandled] = useState<string[]>([]);
  useEffect(() => {
    if (initial.current === null && read.data) initial.current = read.data.slice(0, 5).map(item => item.id);
  }, [read.data]);
  const ids = initial.current ?? read.data?.slice(0, 5).map(item => item.id) ?? [];
  const next = ids.map(id => read.data?.find(item => item.id === id)).find(item => item && !handled.includes(item.id));
  if (read.isPending) return <MoneyLoading/>;
  if (read.isError) return <MoneyError retry={() => void read.refetch()}>Review suggestions could not be loaded.</MoneyError>;
  return <div className="money-stack"><div className="money-between"><p className="money-meta">{Math.min(ids.length, handled.length + (next ? 1 : 0))} of {ids.length || 5} in this review</p><ShowAmounts/></div>
    {next ? <InsightCard key={next.id} item={next} snapshot={snapshot} Done={id => setHandled(old => [...old, id])}/>
      : <MoneyEmpty title="Review complete">New evidence can bring a fresh review batch.</MoneyEmpty>}
  </div>;
}
