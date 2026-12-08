import { useQuery } from '@tanstack/react-query';
import { Banknote, FileCheck2, MessageSquare, ReceiptText, Tag, TrendingUp } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { readDeviceSession } from '../../data/deviceSession';
import { getDemoProfile, getMode } from '../../data/mode';
import { getMoneyApi } from '../../data/money';
import type { Entry, MoneyCommand, MoneySnapshot } from '../../data/money/contract';
import { useRefreshMoney } from '../../data/money/queries';
import { isFlagOn } from '../../flags';
import { Checkbox, ListRow, Sheet, useSnackbar } from '../../ui/v8';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { formText } from './forms';
import { hiddenAmount, maskMoney, moneyDate, parseRupees } from './format';
import { canApproveProposal, isCurrentReviewSuggestion, makeReviewChange, mergeReviewQueue, proposalEntryNos, reviewImpact, reviewImpactNote, reviewKey, reviewMinor, reviewObject, reviewText,
  reviewUndoMs, reviewVersionKey, runReviewChange, suggestionPatch, type ReviewPatch, type ReviewQueueItem } from './reviewQueueModel';
import './reviewQueue.css';
import { keepsClassificationDetails, readCompleteReviewClassification, readReviewClassification } from './reviewClassification';
import { announcePendingMoneyChange, stageMoneyChange, usePendingMoneyChanges } from './pendingMoneyChanges';
import { canApproveOriginalCategorisation, proposalEditorSeed } from './proposalEditor';
import { ProposalFields, readProposalValues } from './ProposalFields';
import { CategorisationProposalEditor } from './CategorisationProposalEditor';

const queueChanges = new Set<() => void>();
const pendingReviews = new Map<string, ReadonlySet<string>>();
const localReviews = new Map<string, Set<string>>();
let queueRevision = 0;
function publishQueueChange() {
  queueRevision++;
  for (const listener of queueChanges) listener();
}
function subscribeQueue(listener: () => void) {
  queueChanges.add(listener);
  return () => { queueChanges.delete(listener); };
}
const getQueueRevision = () => queueRevision;

function reviewScope(mode = getMode()) {
  return mode === 'demo' ? `demo:${getDemoProfile()}` : `live:${authOwner() ?? readDeviceSession()?.ownerId ?? authGeneration()}`;
}

function readLocalReviews(scope: string) {
  const cached = localReviews.get(scope);
  if (cached) return cached;
  let saved: unknown;
  try { saved = JSON.parse(sessionStorage.getItem(`lemma.money.reviewed.${scope}`) ?? '[]'); } catch { /* Storage can be disabled. */ }
  const keys = new Set<string>(Array.isArray(saved) ? saved.filter((key): key is string => typeof key === 'string') : []);
  localReviews.set(scope, keys);
  return keys;
}

function rememberReview(scope: string, key: string) {
  const records = readLocalReviews(scope);
  records.add(key);
  if (records.size > 500) records.delete(records.values().next().value!);
  try { sessionStorage.setItem(`lemma.money.reviewed.${scope}`, JSON.stringify([...records])); } catch { /* The current tab still remembers it. */ }
}

export function useMoneyReviewQueue(snapshot: MoneySnapshot, enabled = true) {
  const [expiryRevision, setExpiryRevision] = useState(0);
  const now = Date.now();
  const nextExpiry = enabled ? snapshot.proposals.reduce((earliest, proposal) => canApproveProposal(proposal, snapshot, now)
    ? Math.min(earliest, Date.parse(proposal.expiresAt)) : earliest, Infinity) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    // A proposal can last 30 days, longer than a browser timer can wait.
    const delay = Math.min(2_147_483_647, Math.max(0, nextExpiry - Date.now()));
    const timer = setTimeout(() => setExpiryRevision(revision => revision + 1), delay);
    return () => clearTimeout(timer);
  }, [nextExpiry, expiryRevision]);

  const suggestions = useQuery({
    queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'review-deck'],
    queryFn: () => getMoneyApi().reviewQueue?.() ?? Promise.resolve([]), retry: false,
    enabled: enabled && snapshot.mode === 'live',
  });
  useSyncExternalStore(subscribeQueue, getQueueRevision, getQueueRevision);
  const scope = reviewScope(snapshot.mode);
  const pendingKeys = pendingReviews.get(scope);
  const durable = usePendingMoneyChanges().filter(row => row.kind === 'review' && row.status !== 'conflict');
  const durableKeys = new Set(durable.flatMap(row => row.refs));
  const remembered = enabled ? readLocalReviews(scope) : null;
  const items = enabled ? mergeReviewQueue(snapshot, suggestions.data ?? [], isFlagOn('moneyInvest'), now).filter(item =>
    !pendingKeys?.has(reviewVersionKey(item)) && !durableKeys.has(reviewVersionKey(item)) && !remembered?.has(reviewVersionKey(item))) : [];
  return { items, busy: !!pendingKeys || durable.length > 0, pending: enabled && snapshot.mode === 'live' && suggestions.isPending,
    error: suggestions.isError, retry: () => { void suggestions.refetch(); } };
}

const suggestionTitles = {
  match_uncertain: 'Match payment evidence', category_uncertain: 'Confirm a category', duplicate_suspect: 'Possible duplicate charge',
  series_confirm: 'Confirm a recurring entry', reconcile_difference: 'Review reconciliation',
};
const entryIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const investmentTitles = {
  rebalance: 'Rebalance plan', harvest_gain: 'Gain harvesting plan', harvest_loss: 'Loss harvesting plan', deploy: 'New-money allocation',
};

function describeReview(item: ReviewQueueItem, snapshot: MoneySnapshot) {
  switch (item.type) {
    case 'proposal': return { title: item.row.title, hiddenTitle: 'Money proposal', source: 'AI chat', date: item.row.createdAt, icon: MessageSquare,
      amount: reviewMinor(reviewObject(item.row.patch.patch).amountMinor ?? item.row.patch.amountMinor) };
    case 'investment': return { title: investmentTitles[item.row.kind] ?? 'Investment plan', source: 'Investment planning', date: item.row.createdAt, icon: TrendingUp };
    case 'wishlist': return { title: item.row.title, source: 'Wishlist', date: item.row.checkOn, icon: Tag, amount: item.row.amountMinor };
    case 'entry': return { title: item.row.merchantText || (item.row.status === 'draft' ? 'Draft entry' : 'Uncategorised entry'), source: item.row.importBatchId ? 'Statement' :
      item.row.grade === 'alert' ? 'Bank alert' : item.row.grade === 'reported' ? 'Entered by you' : 'Ledger', date: item.row.valueOn, icon: ReceiptText, amount: item.row.amountMinor };
    case 'suggestion': {
      const source = snapshot.evidence.find(row => row.id === item.row.refId);
      const entry = snapshot.entries.find(row => row.id === item.row.refId);
      const label = source ? { statement: 'Statement', sms: 'Bank message', notification: 'Bank alert', manual: 'Entered by you',
        cas: 'Investment statement', provider: 'Provider', receipt: 'Receipt' }[source.kind] : null;
      return { title: item.row.label || suggestionTitles[item.row.kind], source: label ?? (item.row.kind === 'reconcile_difference' || entry?.importBatchId ? 'Statement' : 'Ledger'),
        date: entry?.valueOn ?? source?.asOf ?? item.row.dueOn, icon: FileCheck2, amount: entry?.amountMinor ?? reviewMinor(item.row.meta.differenceMinor) };
    }
  }
}

function canApprove(item: ReviewQueueItem, snapshot: MoneySnapshot) {
  switch (item.type) {
    case 'proposal': return canApproveProposal(item.row, snapshot);
    case 'investment': return item.row.watermark === snapshot.watermark;
    case 'suggestion': return isCurrentReviewSuggestion(item.row, snapshot) && !!suggestionPatch(item.row, snapshot);
    case 'entry': return item.row.status === 'posted';
    case 'wishlist': return true;
  }
}

export function ReviewDetails({ item, snapshot }: { item: ReviewQueueItem; snapshot: MoneySnapshot }) {
  const { hidden } = useMoneyPrivacy();
  switch (item.type) {
    case 'proposal': return hidden ? null : <>
      {item.row.reason && <blockquote><PrivateText>{item.row.reason}</PrivateText></blockquote>}
      {!!item.row.effects.length && <ul>{item.row.effects.map((effect, index) => <li key={index}><PrivateText>{effect}</PrivateText></li>)}</ul>}
      <details className="money-review-change"><summary>Change details</summary>
        <pre className="money-raw-proof">{JSON.stringify(item.row.patch, null, 2)}</pre>
        <p className="money-meta">Evidence snapshot {item.row.snapshotHash}</p>
      </details>
    </>;
    case 'investment': return <>
      <p>Approval records the plan for review before any brokerage handoff.</p>
      <ul>{item.row.legs.map((leg, index) => 'symbol' in leg ? <li key={index}>
        {leg.side === 'BUY' ? 'Buy' : 'Sell'} {hidden ? 'holding' : leg.symbol} · <Amount minor={leg.quantity * leg.priceMinor}/>
      </li> : <li key={index}>{leg.assetClass} · <Amount minor={leg.amountMinor}/></li>)}</ul>
      <MoneyLink to={`/money/invest/plans/${item.row.id}`}>See plan and costs</MoneyLink>
    </>;
    case 'entry': {
      const account = snapshot.accounts.find(row => row.id === item.row.accountId);
      const category = snapshot.categories.find(row => row.id === item.row.categoryId);
      return <>
        <p><PrivateText>{account?.label ?? 'Account unavailable'}</PrivateText> · <PrivateText>{category?.label ?? 'Uncategorised'}</PrivateText></p>
        {!hidden && item.row.noteText && <blockquote><PrivateText>{item.row.noteText}</PrivateText></blockquote>}
        {item.row.status === 'draft' && <p>This entry is awaiting its source to post it. Review its evidence before making a separate entry.</p>}
      </>;
    }
    case 'wishlist': return <p>Keep this item on your list or remove it.</p>;
    case 'suggestion': {
      const { row } = item;
      const target = row.kind === 'category_uncertain' ? row.refId : reviewText(row.meta.entryId) || reviewText(row.meta.targetEntryId) || row.refId;
      const targets = row.kind === 'duplicate_suspect' && Array.isArray(row.meta.entryIds)
        ? [...new Set(row.meta.entryIds.filter((id): id is string => typeof id === 'string' && entryIdPattern.test(id)))].slice(0, 5) :
          snapshot.entries.some(entry => entry.id === target) || row.kind === 'category_uncertain' && entryIdPattern.test(target) ||
          row.kind === 'match_uncertain' && target !== row.refId ? [target] : [];
      const source = snapshot.evidence.find(candidate => candidate.id === row.refId);
      const category = snapshot.categories.find(candidate => candidate.id === (reviewText(row.meta.categoryId) || reviewText(row.meta.suggestedCategoryId)));
      const series = reviewObject(row.meta.series ?? row.meta);
      const nextOn = reviewText(series.nextOn);
      return <>
        {row.detail && <p><PrivateText>{row.detail}</PrivateText></p>}
        {source?.label && !hidden && <blockquote><PrivateText>{source.label}</PrivateText></blockquote>}
        {targets.map(id => {
          const entry = snapshot.entries.find(candidate => candidate.id === id);
          return <MoneyLink key={id} to={`/money/spend/e/${id}`}><PrivateText>{entry?.merchantText || 'Open ledger entry'}</PrivateText>
            {entry && <> · {moneyDate(entry.valueOn)} · <Amount minor={entry.amountMinor} signed/></>}</MoneyLink>;
        })}
        {row.kind === 'category_uncertain' && <p>Proposed category: <PrivateText>{category?.label ?? 'Choose a category in Edit'}</PrivateText></p>}
        {row.kind === 'series_confirm' && <section aria-label="Proposed recurrence" className="money-review-editor">
          <p><PrivateText>{reviewText(series.label) || 'Recurring payment'}</PrivateText> · {series.kind === 'income' ? 'Income' : 'Expense'}</p>
          <p>Amount: <Amount minor={reviewMinor(series.amountMinor)} detail/></p>
          <p>Recurrence: {reviewText(series.cadence) || reviewText(row.meta.period) || 'Choose in Edit'}</p>
          <p>Next date: {/^\d{4}-\d{2}-\d{2}$/.test(nextOn) ? moneyDate(nextOn) : 'Not provided'}</p>
        </section>}
        {row.meta.previousMinor != null && row.meta.newMinor != null && <p>Recent amount change: <Amount minor={reviewMinor(row.meta.previousMinor)} detail/> to <Amount minor={reviewMinor(row.meta.newMinor)} detail/></p>}
        {row.kind === 'reconcile_difference' && <p>Unexplained difference: <Amount minor={reviewMinor(row.meta.differenceMinor)} signed detail/></p>}
        {row.kind === 'reconcile_difference' && <MoneyLink to={row.meta.batchId ? `/money/import/${reviewText(row.meta.batchId)}` : '/money/import'}>See statement proof</MoneyLink>}
      </>;
    }
  }
}

function CategoryField({ snapshot, row, selected }: { snapshot: MoneySnapshot; row?: Entry; selected?: string }) {
  const { hidden } = useMoneyPrivacy();
  return <label>Category<select name="categoryId" defaultValue={selected ?? row?.categoryId ?? ''} required>
    <option value="">Choose category</option>
    {snapshot.categories.filter(category => category.label !== 'Uncategorised' && (!row || !category.kind || category.kind === (row.kind === 'income' ? 'income' : 'expense')))
      .map(category => <option key={category.id} value={category.id}>{hidden ? maskMoney(category.label).replaceAll(hiddenAmount, 'hidden amount') : category.label}</option>)}
  </select></label>;
}

function ReviewEditor({ item, snapshot, busy, close, decide }: { item: ReviewQueueItem; snapshot: MoneySnapshot; busy: boolean;
  close: () => void; decide: (patch: ReviewPatch) => void }) {
  const { hidden } = useMoneyPrivacy();
  const form = useRef<HTMLFormElement>(null);
  const nextReason = useRef(2);
  const [reasons, setReasons] = useState([1]);
  const proposed = item.type === 'proposal' ? proposalEntryNos(item.row) : [];
  const proposal = item.type === 'proposal' && item.row.kind !== 'categorise' ? proposalEditorSeed(item.row) : null;
  const [proposalValues, setProposalValues] = useState(proposal?.values ?? {});
  const [entries, setEntries] = useState(() => new Set(proposed));
  const [error, setError] = useState('');
  const insight = item.type === 'suggestion' ? item.row : null;
  const current = item.type === 'entry' ? item.row : snapshot.entries.find(row => row.id === insight?.refId);
  const editableEntry = item.type === 'entry' && item.row.status === 'posted';
  const editableSuggestion = insight && ['category_uncertain', 'series_confirm', 'reconcile_difference'].includes(insight.kind);
  const stale = item.type === 'proposal' ? !canApprove(item, snapshot) : insight !== null && !isCurrentReviewSuggestion(insight, snapshot);
  const editable = editableEntry || editableSuggestion || proposed.length > 0 || !!proposal;
  const entryId = insight?.kind === 'category_uncertain' && entryIdPattern.test(insight.refId) ? insight.refId : current?.id;
  const returnPath = item.type === 'wishlist' ? '/money/wishlist' : item.type === 'investment' ? `/money/invest/plans/${item.row.id}` : entryId ? `/money/spend/e/${entryId}` : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (hidden || busy || stale) return;
    const values = new FormData(event.currentTarget);
    const categoryId = formText(values, 'categoryId');
    if (proposal) {
      try { decide({ proposalPatch: readProposalValues(proposalValues, proposal.values) }); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Check the edited values.'); }
    } else if (editableEntry || insight?.kind === 'category_uncertain') {
      decide({ categoryId });
    } else if (insight?.kind === 'series_confirm') {
      decide({ cadence: formText(values, 'cadence') });
    } else if (insight?.kind === 'reconcile_difference') {
      const items = reasons.map(id => ({ label: formText(values, `label-${id}`), amountMinor: parseRupees(formText(values, `amount-${id}`)) }));
      const total = items.reduce((sum, row) => sum + (row.amountMinor ?? 0), 0);
      if (items.some(row => !row.label || row.amountMinor == null) || !Number.isSafeInteger(total) || total !== reviewMinor(insight.meta.differenceMinor)) {
        setError('Enter reasons and signed amounts that add up to the difference.'); return;
      }
      decide({ items });
    } else if (entries.size) {
      decide({ entryNos: [...entries] });
    }
  }

  const categoryId = insight && (reviewText(insight.meta.categoryId) || reviewText(insight.meta.suggestedCategoryId));
  const selectedCadence = insight && reviewText(reviewObject(insight.meta.series ?? insight.meta).cadence);
  return <Sheet open title={editable || item.type === 'entry' ? 'Edit entry' : 'Edit review'} onClose={close} initialDetent="full"
    primary={editable ? { label: 'Save', disabled: hidden || busy || stale || (proposed.length > 0 && entries.size === 0), onClick: () => form.current?.requestSubmit() } : undefined}>
    {hidden && <ShowAmounts/>}
    {stale && <p role="status">Money figures changed. Refresh this item before applying changes.</p>}
    {!hidden && <form ref={form} className="money-review-editor" onSubmit={submit}>
      {proposal && <ProposalFields values={proposalValues} template={proposal.values} snapshot={snapshot} onChange={setProposalValues}/>}
      {editableEntry && <CategoryField row={item.row} snapshot={snapshot}/>}
      {insight?.kind === 'category_uncertain' && <>
        <CategoryField snapshot={snapshot} row={current} selected={categoryId || undefined}/>
        {returnPath && <MoneyLink to={returnPath}>Open ledger entry</MoneyLink>}
      </>}
      {insight?.kind === 'series_confirm' && <label>Recurrence<select name="cadence" defaultValue={selectedCadence || ''} required>
        <option value="">Choose recurrence</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option>
      </select></label>}
      {insight?.kind === 'reconcile_difference' && <>
        <p>Difference <Amount minor={reviewMinor(insight.meta.differenceMinor)} signed/></p>
        {reasons.map(id => <div className="money-review-editor" key={id}>
          <label>Reason for difference<input name={`label-${id}`} maxLength={120} required/></label>
          <label>Signed amount (₹)<input name={`amount-${id}`} inputMode="decimal" required/></label>
          {reasons.length > 1 && <ReviewButton onClick={() => setReasons(reasons.filter(value => value !== id))}>Remove reason</ReviewButton>}
        </div>)}
        {reasons.length < 20 && <ReviewButton onClick={() => setReasons([...reasons, nextReason.current++])}>Add reason</ReviewButton>}
      </>}
      {proposed.length > 0 && <fieldset className="money-review-editor"><legend>Entries to approve</legend>
        {proposed.map(entryNo => <Checkbox key={entryNo} label={`Entry ${entryNo}`} checked={entries.has(entryNo)} onChange={selected => {
          const next = new Set(entries);
          if (selected) next.add(entryNo); else next.delete(entryNo);
          setEntries(next);
        }}/>) }
      </fieldset>}
      {!editable && <>
        <ReviewDetails item={item} snapshot={snapshot}/>
        {returnPath && item.type !== 'investment' && <MoneyLink to={returnPath}>Open {item.type === 'wishlist' ? 'wishlist' : 'entry'}</MoneyLink>}
      </>}
      {error && <p role="alert">{error}</p>}
    </form>}
  </Sheet>;
}

function ReviewButton({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className="v8-control v8-action-button" disabled={disabled} onClick={onClick}>{children}</button>;
}

export function MoneyReviewQueue({ snapshot, initialId }: { snapshot: MoneySnapshot; initialId?: string }) {
  const queue = useMoneyReviewQueue(snapshot);
  const { hidden } = useMoneyPrivacy();
  const online = useOnline();
  const refresh = useRefreshMoney();
  const { show } = useSnackbar();
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const initial = useRef(false);
  const preparing = useRef(false);
  const active = queue.items.find(item => reviewKey(item) === selected);
  const details = active ? describeReview(active, snapshot) : null;

  useEffect(() => {
    if (initial.current || !initialId) return;
    const item = queue.items.find(item => item.row.id === initialId);
    if (item) { initial.current = true; setSelected(reviewKey(item)); }
  }, [initialId, queue.items]);

  function close() { setSelected(null); setEditing(null); }

  async function decide(item: ReviewQueueItem, decision: 'approve' | 'reject', edits?: ReviewPatch) {
    if ((decision === 'approve' && hidden) || (!online && snapshot.mode === 'live')) return;
    const scope = reviewScope(snapshot.mode);
    if (pendingReviews.has(scope) || preparing.current) return;
    const categorisationEdit = snapshot.mode === 'live' && item.type === 'proposal' && item.row.kind === 'categorise' && !!edits?.proposalPatch;
    const proposalSourceHash = categorisationEdit && typeof edits?.categorisationSourceHash === 'string' ? edits.categorisationSourceHash : undefined;
    if (categorisationEdit && (!proposalSourceHash || proposalSourceHash !== snapshot.watermark)) return;
    const generation = authGeneration();
    const current = () => generation === authGeneration() && scope === reviewScope();
    const liveApproval = decision === 'approve' && snapshot.mode === 'live';
    const originalCategorisation = liveApproval && item.type === 'proposal' && item.row.kind === 'categorise' && !categorisationEdit;
    const categorySuggestion = liveApproval && item.type === 'suggestion' && item.row.kind === 'category_uncertain';
    const postedCategoryEdit = liveApproval && item.type === 'entry' && item.row.status === 'posted' && item.row.classificationId && edits?.categoryId;
    if (originalCategorisation || categorySuggestion || postedCategoryEdit) {
      preparing.current = true;
      try {
        if (originalCategorisation) {
          const keepsDetails = await canApproveOriginalCategorisation(item.row, snapshot);
          if (!current()) return;
          if (!keepsDetails) { setEditing(reviewVersionKey(item)); return; }
        } else if (categorySuggestion) {
          const entry = item.row.watermark && isCurrentReviewSuggestion(item.row, snapshot)
            ? snapshot.entries.find(row => row.id === item.row.refId) ?? await getMoneyApi().getEntry(item.row.refId) : null;
          if (!current()) return;
          const recorded = entry?.id === item.row.refId && entry.status === 'posted' ? await readCompleteReviewClassification(entry) : null;
          if (!current()) return;
          if (!recorded || !keepsClassificationDetails(recorded.splits)) {
            show({ message: 'Open the ledger entry to keep its splits, notes and tags when changing its category.' });
            return;
          }
        } else if (postedCategoryEdit) {
          edits = { ...edits, completeSplits: await readReviewClassification(item.row, reviewText(edits?.categoryId)) };
          if (!current()) return;
        }
      } catch {
        if (current()) show({ message: 'Could not verify the full entry details. Refresh before reviewing.' });
        return;
      } finally { preparing.current = false; }
    }
    const change = makeReviewChange(item, snapshot, decision, edits);
    if (!change) {
      if (decision === 'approve' && item.type === 'entry' && !edits) setEditing(reviewVersionKey(item));
      return;
    }
    const key = reviewVersionKey(item);
    const backingEntry = decision === 'reject' && item.type === 'suggestion' && item.row.kind === 'category_uncertain'
      && isCurrentReviewSuggestion(item.row, snapshot)
      ? snapshot.entries.find(row => row.id === item.row.refId) : undefined;
    const backingKey = backingEntry ? reviewVersionKey({ type: 'entry', row: backingEntry }) : null;
    const rememberedKeys = [change.remember && key, backingKey].filter((value): value is string => !!value);
    pendingReviews.set(scope, new Set([key, ...rememberedKeys]));
    publishQueueChange();
    close();
    if (change.command && !change.inverse) {
      try {
        const staged = await stageMoneyChange({ commands: [change.command, ...change.followUp ?? []], kind: 'review', refs: [key, ...rememberedKeys], proposalSourceHash,
          message: 'Review decision saved on this device.' });
        pendingReviews.delete(scope);
        publishQueueChange();
        if (current()) announcePendingMoneyChange(staged, show, change.followUp ? 'Edited review saved on this device.' :
          decision === 'approve' ? 'Approval saved on this device.' : 'Rejection saved on this device.', current);
      } catch {
        pendingReviews.delete(scope);
        publishQueueChange();
        if (current()) show({ message: 'Could not save this review. Try again.' });
      }
      return;
    }
    async function command(value: MoneyCommand) {
      if (!current()) throw new Error('Money account changed');
      const receipt = await getMoneyApi().command(value);
      if (!current()) throw new Error('Money account changed');
      await refresh().catch(() => undefined);
      if (receipt.status !== 'applied' && receipt.status !== 'replayed') throw new Error('Review changed');
      return receipt;
    }
    let dismiss: (() => boolean) | undefined;
    const restore = runReviewChange({
      apply: () => change.command ? command(change.command) : null,
      revert: change.command && change.inverse ? async receipt => { if (receipt) await command(change.inverse!(receipt)); } : undefined,
      expired: () => { dismiss?.(); },
      finished: undone => {
        pendingReviews.delete(scope);
        if (!undone && current()) for (const remembered of rememberedKeys) rememberReview(scope, remembered);
        publishQueueChange();
        dismiss?.();
      },
      failed: undone => {
        pendingReviews.delete(scope);
        if (undone && current()) for (const remembered of rememberedKeys) rememberReview(scope, remembered);
        publishQueueChange();
        dismiss?.();
        if (current()) show({ message: undone ? 'Could not undo this review' : 'Could not save this review. Try again.' });
      },
    });
    dismiss = show({ message: !change.command ? item.type === 'entry' && item.row.status === 'posted' ? 'Review dismissed' : 'Set aside for this visit' : decision === 'approve' ? 'Review approved' : 'Review rejected', durationMs: reviewUndoMs,
      action: { label: 'Undo', onClick: () => { if (current()) restore(); } } });
  }

  const disabled = queue.busy || (!online && snapshot.mode === 'live');
  return <section className="money-review-queue" aria-label="To review">
    <p className="money-review-count" aria-live="polite">{queue.items.length} {queue.items.length === 1 ? 'item' : 'items'} to review</p>
    {queue.pending && <MoneyLoading/>}
    {queue.error && <MoneyError retry={queue.retry}>Could not load suggestions.</MoneyError>}
    {queue.items.length ? <ul className="money-review-list">{queue.items.map(item => {
      const { title, hiddenTitle, date, source, icon: Icon, amount } = describeReview(item, snapshot);
      return <li key={reviewKey(item)}><ListRow title={<PrivateText>{hidden ? hiddenTitle ?? title : title}</PrivateText>}
        leading={<Icon/>} subtitle={<>{source}{date && ` · ${moneyDate(date)}`}</>} value={amount == null ? undefined : <Amount minor={amount} signed/>}
        onOpen={() => { setEditing(null); setSelected(reviewKey(item)); }}/></li>;
    })}</ul> : !queue.pending && !queue.error && <MoneyEmpty title="You’re caught up">New items that need your review will appear here.</MoneyEmpty>}
    {snapshot.notices.some(notice => notice.href.includes('import') && !queue.items.some(item => item.row.id === notice.id)) && <MoneyLink to="/money/import">Review statement rows</MoneyLink>}
    {active && details && (editing === reviewVersionKey(active) ? (
      active.type === 'proposal' && active.row.kind === 'categorise' && snapshot.mode === 'live' ?
        <CategorisationProposalEditor key={reviewVersionKey(active)} proposal={active.row} snapshot={snapshot} busy={disabled}
          stale={!canApprove(active, snapshot)} close={() => setEditing(null)}
          save={(proposalPatch, categorisationSourceHash) => { void decide(active, 'approve', { proposalPatch, categorisationSourceHash }); }}/> :
        <ReviewEditor key={reviewKey(active)} item={active} snapshot={snapshot} busy={disabled} close={() => setEditing(null)}
          decide={patch => decide(active, 'approve', patch)}/>
    ) : <Sheet open title={<PrivateText>{hidden ? details.hiddenTitle ?? details.title : details.title}</PrivateText>}
      onClose={close} cancelLabel="Close" initialDetent="half" primary={{ label: 'Approve', disabled: disabled || hidden || !canApprove(active, snapshot), onClick: () => decide(active, 'approve') }}>
      <div className="money-review-sheet">
        <div className="money-review-source"><details.icon aria-hidden="true" size={18}/>{details.source}{details.date && ` · ${moneyDate(details.date)}`}
          {details.amount != null && <Amount minor={details.amount} signed detail/>}</div>
        <ReviewDetails item={active} snapshot={snapshot}/>
        <p className="money-review-impact"><Banknote aria-hidden="true" size={20}/><span>Safe to spend after this:</span> <Amount minor={reviewImpact(snapshot, active)}/></p>
        {reviewImpactNote(active) && <p className="money-meta">{reviewImpactNote(active)}</p>}
        {hidden && <ShowAmounts/>}
        <div className="money-review-buttons"><ReviewButton onClick={() => setEditing(reviewVersionKey(active))}>Edit</ReviewButton>
          <ReviewButton disabled={disabled} onClick={() => decide(active, 'reject')}>{active.type === 'entry' && active.row.status === 'draft' || active.type === 'investment' ? 'Later' : 'Reject'}</ReviewButton></div>
      </div>
    </Sheet>)}
  </section>;
}
