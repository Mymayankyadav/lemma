import { getMoneyApi } from '../../data/money';
import type { Category, Entry, MoneyCommand, MoneyReceipt } from '../../data/money/contract';
import { getMoneyOwnerSession } from '../../data/money/session';
import { makeMoneyCommand } from '../../data/money/value';

type Classification = { id: string; version: number; splits: Record<string, unknown>[] };

function verifiedSplits(row: Classification, entry: Entry) {
  if (row.id !== entry.classificationId || row.version !== entry.classificationVersion || !Array.isArray(row.splits) || !row.splits.length ||
    row.splits.some(split => !split || typeof split !== 'object' || Array.isArray(split))) {
    throw new Error('The entry changed. Refresh before editing it.');
  }
  return row.splits;
}

export function replaceReviewCategory(row: Classification, entry: Entry, categoryId: string) {
  // Entry.splits is a display projection: it omits every split's tags and all
  // but the first note. Read the owner-protected full row before changing it.
  return verifiedSplits(row, entry).map((split, index) => index === 0 ? { ...split, categoryId } : { ...split });
}

export async function readCompleteReviewClassification(entry: Entry) {
  if (!entry.classificationId || !Number.isSafeInteger(entry.classificationVersion)) {
    throw new Error('Refresh the entry before editing its classification.');
  }
  const session = await getMoneyOwnerSession();
  const { data, error } = await session.client.from('money_classifications').select('id,version,splits')
    .eq('user_id', session.owner).eq('id', entry.classificationId).single();
  session.assertCurrent();
  if (error || !data) throw new Error('Could not load the complete entry classification.');
  const row = data as Classification;
  verifiedSplits(row, entry);
  return row;
}

export function keepsClassificationDetails(recorded: readonly Record<string, unknown>[], proposed: readonly Record<string, unknown>[] = [{}]) {
  // A category-only command replaces the classification with one unannotated split.
  return recorded.length > 0 && proposed.length >= recorded.length && recorded.every(({ noteText, tags }, index) => {
    const replacement = proposed[index];
    return (!noteText || replacement.noteText === noteText) && (tags == null || Array.isArray(tags) && tags.every(tag =>
      Array.isArray(replacement.tags) && replacement.tags.includes(tag)));
  });
}

export async function readReplacementEntryNote(entry: Entry): Promise<string> {
  const session = await getMoneyOwnerSession();
  const { data, error } = await session.client.from('money_entries').select('description_text')
    .eq('user_id', session.owner).eq('id', entry.id).eq('version', entry.version).single();
  session.assertCurrent();
  if (error || !data) throw new Error('Could not load the original entry note. Refresh before editing it.');
  return data.description_text ?? '';
}

// The ledger RPC supports this resource and checks its own version. The app's
// existing MoneyCommand union only lists resources used by its other callers.
const classificationResource = 'money_classifications' as MoneyCommand['resource'];

export function makeClassificationCommand(row: Pick<Classification, 'id' | 'version'>, splits: Record<string, unknown>[], version = row.version) {
  return makeMoneyCommand(classificationResource, 'classify', { splits }, row.id, version);
}

export function undoClassificationCommand(row: Classification, receipt: MoneyReceipt) {
  const version = receipt.changed.find(change => change.resource === classificationResource && change.id === row.id)?.version;
  return version ? makeClassificationCommand(row, row.splits, version) : null;
}

export function restoreClassificationCommand(id: string, receipt: MoneyReceipt) {
  const version = receipt.changed.find(change => change.resource === classificationResource && change.id === id)?.version;
  return version && receipt.actionNo ? makeMoneyCommand(classificationResource, 'restore', { actionNo: receipt.actionNo }, id, version) : null;
}

export function editedSplitClassification(row: Classification, entry: Entry, edits: {id: number; categoryId: string; amountMinor: number}[]) {
  const original = verifiedSplits(row, entry);
  if (original.length > 1 && original.length !== entry.splits.length) throw new Error('The entry changed. Refresh before editing its splits.');
  return edits.map(({id, categoryId, amountMinor}) => ({ ...original[id], categoryId, amountBaseMinor: amountMinor }));
}

export async function readReviewClassification(entry: Entry, categoryId: string) {
  return replaceReviewCategory(await readCompleteReviewClassification(entry), entry, categoryId);
}

export async function uncategorisedCategoryId(categories: readonly Category[], kind: 'income' | 'expense') {
  const key = `uncategorised.${kind}`;
  const existing = categories.find(category => 'key' in category && category.key === key);
  if (existing) return existing.id;

  const session = await getMoneyOwnerSession();
  async function read() {
    session.assertCurrent();
    const {data, error} = await session.client.from('money_categories').select('id')
      .eq('user_id', session.owner).eq('key', key).eq('kind', kind).eq('archived', false).maybeSingle();
    session.assertCurrent();
    if (error) throw new Error('Could not find the Uncategorised category.');
    return data?.id as string | undefined;
  }
  const id = await read();
  if (id) return id;
  // The ledger normally creates this category during a first uncategorised
  // entry. The edit supplies complete splits, so it needs the same ID first.
  const command = makeMoneyCommand('money_categories', 'create', {key, kind, label: 'Uncategorised'});
  session.assertCurrent();
  const receipt = await getMoneyApi().command(command);
  session.assertCurrent();
  if (receipt.status === 'applied' || receipt.status === 'replayed') return command.target.id;
  const concurrent = await read();
  if (concurrent) return concurrent;
  throw new Error('Could not save the Uncategorised category. Try again.');
}

export function replacementClassification(row: Classification, entry: Entry, values: {amountMinor: number; categoryId: string | null; noteText?: string}) {
  const splits = verifiedSplits(row, entry);
  if (splits.length > 1 && (values.amountMinor !== entry.amountMinor || values.categoryId !== entry.categoryId))
    throw new Error('Use Split to combine or recategorise the parts before changing this entry’s amount or category.');
  if (splits.length === 1 && !values.categoryId) throw new Error('Choose an active entry category.');
  return splits.map((split, index) => ({ ...split,
    ...(splits.length === 1 ? {amountBaseMinor: -values.amountMinor, categoryId: values.categoryId} : {}),
    ...(index === 0 && values.noteText !== undefined ? {noteText: values.noteText} : {}),
  }));
}
