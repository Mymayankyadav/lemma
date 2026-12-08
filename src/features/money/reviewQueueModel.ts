import { purchaseWhatIf, safeToSpend } from '../../../supabase/functions/_shared/money/forecast';
import type { Entry, MoneyCommand, MoneyProposal, MoneyReceipt, MoneySnapshot, WishlistItem } from '../../data/money/contract';
import type { InvestmentPlan } from '../../data/money/investment-report';
import type { MoneyReviewItem } from '../../data/money/review';
import { makeMoneyCommand, minor } from '../../data/money/value';
import { moneyViewDate } from './format';
import { reserveDecision } from './forecastPresentation';
import { editedProposalCommands } from './proposalEditor';
import { restoreClassificationCommand } from './reviewClassification';

type ReviewRecord = { id: string; version: number };
export type ReviewQueueItem =
  | { type: 'proposal'; row: MoneyProposal }
  | { type: 'investment'; row: InvestmentPlan }
  | { type: 'suggestion'; row: MoneyReviewItem }
  | { type: 'entry'; row: Entry }
  | { type: 'wishlist'; row: WishlistItem };

export function reviewKey(item: ReviewQueueItem) {
  return `${item.type}:${item.row.id}`;
}

export function reviewVersionKey(item: ReviewQueueItem) {
  return `${reviewKey(item)}:${item.row.version}`;
}

export function canApproveProposal(proposal: MoneyProposal, snapshot: MoneySnapshot, now = Date.now()) {
  return proposal.status === 'pending' && proposal.snapshotHash === snapshot.watermark && Date.parse(proposal.expiresAt) > now;
}

export function isCurrentReviewSuggestion(row: MoneyReviewItem, snapshot: MoneySnapshot) {
  return !row.watermark || row.watermark === snapshot.watermark;
}

export function mergeReviewQueue(snapshot: MoneySnapshot, suggestions: readonly MoneyReviewItem[], invest: boolean, now = Date.now()): ReviewQueueItem[] {
  const uncategorised = new Set(snapshot.categories.filter(category => category.label === 'Uncategorised').map(category => category.id));
  const today = moneyViewDate(snapshot);
  const items: ReviewQueueItem[] = [
    ...snapshot.proposals.filter(row => row.status === 'pending').map(row => ({ type: 'proposal' as const, row })),
    ...(invest ? (snapshot.investPlans ?? []).filter(row => row.status === 'proposed').map(row => ({ type: 'investment' as const, row })) : []),
    ...suggestions.map(row => ({ type: 'suggestion' as const, row })),
    ...snapshot.entries.filter(row => row.status === 'draft' || (
      row.status === 'posted' && row.kind === 'expense' && (!row.categoryId || uncategorised.has(row.categoryId))
    )).map(row => ({ type: 'entry' as const, row })),
    ...snapshot.wishlist.filter(row => row.status === 'waiting' && row.checkOn <= today).map(row => ({ type: 'wishlist' as const, row })),
  ];
  const unique = new Map<string, ReviewQueueItem>();
  for (const item of items) {
    const key = reviewKey(item);
    if ((unique.get(key)?.row.version ?? 0) < item.row.version) unique.set(key, item);
  }

  // Stale records stay available for dismissal. Only a current proposal or
  // suggestion can stand in for an entry, using the version the queue shows.
  const merged = [...unique.values()];
  const proposedEntries = new Set(merged.flatMap(item => item.type === 'proposal' && canApproveProposal(item.row, snapshot, now)
    ? proposalEntryNos(item.row) : []));
  const suggestedEntries = new Set(merged.flatMap(item => item.type === 'suggestion' && item.row.kind === 'category_uncertain'
    && isCurrentReviewSuggestion(item.row, snapshot) ? [item.row.refId] : []));
  const entryNumbers = new Map(snapshot.entries.map(row => [row.id, Number(reviewObject(row).entryNo)]));
  return merged.filter(item => {
    if (item.type === 'suggestion' && item.row.kind === 'category_uncertain') return !proposedEntries.has(entryNumbers.get(item.row.refId)!);
    if (item.type === 'entry' && item.row.status === 'posted') return !suggestedEntries.has(item.row.id) && !proposedEntries.has(Number(reviewObject(item.row).entryNo));
    return true;
  });
}

export type ReviewPatch = Record<string, unknown>;
export function reviewText(value: unknown) {
  return typeof value === 'string' ? value : '';
}

export function reviewObject(value: unknown): ReviewPatch {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as ReviewPatch : {};
}

export function reviewMinor(value: unknown) {
  try { return value == null ? null : minor(value); } catch { return null; }
}

export function proposalEntryNos(proposal: MoneyProposal) {
  if (proposal.kind !== 'categorise' || !Array.isArray(proposal.patch.items)) return [];
  return [...new Set(proposal.patch.items.map(row => Number(reviewObject(row).entryNo)).filter(value => Number.isSafeInteger(value) && value > 0))];
}

export function suggestionPatch(item: MoneyReviewItem, snapshot: MoneySnapshot): ReviewPatch | null {
  switch (item.kind) {
    case 'category_uncertain': {
      const categoryId = reviewText(item.meta.categoryId) || reviewText(item.meta.suggestedCategoryId);
      return snapshot.categories.some(category => category.id === categoryId) ? { categoryId } : null;
    }
    case 'match_uncertain': {
      const entryId = reviewText(item.meta.entryId) || reviewText(item.meta.targetEntryId);
      return entryId ? { entryId } : null;
    }
    case 'series_confirm': {
      const cadence = reviewText(reviewObject(item.meta.series ?? item.meta).cadence);
      return ['weekly', 'monthly', 'yearly'].includes(cadence) ? { cadence } : null;
    }
    case 'reconcile_difference': return null;
    case 'duplicate_suspect': return {};
  }
}

function isPurchaseRule(row: MoneyProposal) {
  return row.patch.resource === 'money_policies' || (!row.patch.resource && row.kind === 'rule');
}

export function reviewImpactNote(item: ReviewQueueItem) {
  return item.type === 'proposal' && isPurchaseRule(item.row)
    ? 'This rule applies when Lemma checks a purchase. The cash forecast uses your protected reserve setting.'
    : null;
}

export function reviewImpact(snapshot: MoneySnapshot, item: ReviewQueueItem) {
  const safe = snapshot.safeToSpend;
  if (safe?.value == null || safe.grade === 'missing' || safe.grade === 'stale') return null;
  const afterExpense = (amountMinor: number) => purchaseWhatIf({ safeToSpendMinor: safe.value!, amountMinor })?.afterMinor ?? null;
  if (item.type === 'entry' && item.row.status === 'draft' && item.row.kind === 'expense') return afterExpense(Math.abs(item.row.amountMinor));
  if (item.type === 'suggestion' && item.row.kind === 'series_confirm') return null;
  if (item.type !== 'proposal') return safe.value;
  const { row } = item;
  if (isPurchaseRule(row)) return safe.value;
  const patch = row.patch.patch ? reviewObject(row.patch.patch) : row.patch;
  const amount = reviewMinor(patch.amountMinor);
  if (row.patch.resource === 'money_reservations' && row.patch.operation === 'create' && amount != null && amount >= 0)
    return afterExpense(amount);
  const reserve = row.patch.resource === 'money_settings' && row.patch.operation === 'update' ? reviewMinor(patch.reserveMinor) : null;
  if (reserve != null && reserve >= 0) {
    const calculation = reserveDecision(snapshot, snapshot.settings.certainty, safe.value);
    if (calculation) return safeToSpend([calculation.decision.minimumMinor], reserve);
    if (reserve >= snapshot.settings.reserveMinor) return afterExpense(reserve - snapshot.settings.reserveMinor);
    if (safe.value > 0) return safeToSpend([safe.value + snapshot.settings.reserveMinor], reserve);
    return null;
  }
  const expense = row.patch.resource === 'money_entries' && amount != null && amount < 0 ||
    ['expense', 'bill', 'card_due'].includes(reviewText(patch.kind) || row.kind);
  if (expense && amount !== null) return afterExpense(Math.abs(amount));
  if (row.kind === 'series_confirm') return null;
  return safe.value;
}

type Inverse = (receipt: MoneyReceipt) => MoneyCommand;
export type ReviewChange = { command: MoneyCommand; followUp?: MoneyCommand[]; inverse?: Inverse; remember?: boolean } | { command?: undefined; remember: true };

function updatedVersion(receipt: MoneyReceipt, command: MoneyCommand) {
  const version = receipt.changed.find(change => change.resource === command.resource && change.id === command.target.id)?.version;
  if (!version) throw new Error('Missing updated Money version');
  return version;
}

function commandFor(row: ReviewRecord, resource: MoneyCommand['resource'], operation: string, patch: ReviewPatch = {}) {
  return makeMoneyCommand(resource, operation, patch, row.id, row.version);
}

export function makeReviewChange(item: ReviewQueueItem, snapshot: MoneySnapshot, decision: 'approve' | 'reject', edits?: ReviewPatch): ReviewChange | null {
  const approve = decision === 'approve';
  switch (item.type) {
    case 'proposal':
      if (approve && !canApproveProposal(item.row, snapshot)) return null;
      if (approve && edits?.proposalPatch) {
        const commands = editedProposalCommands(item.row, reviewObject(edits.proposalPatch), snapshot.mode);
        return commands ? { command: commands[0], followUp: commands.slice(1) } : null;
      }
      return { command: commandFor(item.row, 'money_proposals', decision, edits) };
    case 'investment':
      if (!approve) return { remember: true };
      if (item.row.watermark !== snapshot.watermark) return null;
      return { command: commandFor(item.row, 'invest_plans', 'accept') };
    case 'wishlist': return { command: commandFor(item.row, 'money_wishlist', approve ? 'answer_check' : 'drop', approve ? { answer: 'yes' } : {}) };
    case 'suggestion': {
      const row = item.row;
      if (approve && !isCurrentReviewSuggestion(row, snapshot)) return null;
      const patch = approve ? edits ?? suggestionPatch(row, snapshot) : {};
      if (!patch) return null;
      const command = commandFor(row, 'money_review_items', approve ? 'accept' : 'dismiss', patch);
      return !approve && row.status === 'open' ? { command, inverse: receipt => makeMoneyCommand(command.resource, 'reopen', {}, row.id, updatedVersion(receipt, command)) } : { command };
    }
    case 'entry': {
      const row = item.row;
      if (!approve) return { remember: true };
      // A pending bank fact is not a draft capture. There is no command to post it;
      // making another manual entry would count the same debit twice.
      if (row.status === 'draft') return null;
      const categoryId = reviewText(edits?.categoryId);
      if (!snapshot.categories.some(category => category.id === categoryId)) return null;
      if (snapshot.mode === 'live' && row.classificationId && row.classificationVersion) {
        // Address the versioned classification directly so its complete prior splits are journaled.
        const resource = 'money_classifications' as MoneyCommand['resource'];
        const splits = edits?.completeSplits;
        if (!Array.isArray(splits) || !splits.length) return null;
        const command = makeMoneyCommand(resource, 'classify', { splits }, row.classificationId, row.classificationVersion);
        return { command, inverse: receipt => {
          const inverse = restoreClassificationCommand(command.target.id, receipt);
          if (!inverse) throw new Error('Missing classification journal receipt');
          return inverse;
        } };
      }
      const command = commandFor(row, 'money_entries', 'classify', edits);
      return { command, inverse: receipt => makeMoneyCommand(command.resource, 'classify',
        row.splits.length ? { splits: row.splits } : { categoryId: row.categoryId }, row.id, updatedVersion(receipt, command)) };
    }
  }
}

export const reviewUndoMs = 5_000;

/** Make an invertible write now, or hold an irreversible write until the Undo window closes. */
export function runReviewChange<T>({ apply, revert, expired, finished, failed }: {
  apply: () => T | Promise<T>;
  revert?: (result: T) => void | Promise<void>;
  expired?: () => void;
  finished: (undone: boolean) => void;
  failed: (undo: boolean) => void;
}) {
  let available = true;
  const deferred = () => Promise.resolve().then(apply);
  const applying = revert ? deferred() : null;
  const timer = setTimeout(() => {
    available = false;
    expired?.();
    if (applying) void applying.then(() => finished(false), () => undefined);
    else void deferred().then(() => finished(false), () => failed(false));
  }, reviewUndoMs);
  void applying?.catch(() => {
    available = false;
    clearTimeout(timer);
    failed(false);
  });
  return () => {
    if (!available) return false;
    available = false;
    clearTimeout(timer);
    if (applying && revert) void applying.then(result => Promise.resolve(revert(result)).then(() => finished(true)), () => undefined).catch(() => failed(true));
    else finished(true);
    return true;
  };
}
