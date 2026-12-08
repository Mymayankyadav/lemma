import type { Entry } from '../../data/money/contract';
import { getMoneyOwnerSession } from '../../data/money/session';

type Classification = { id: string; version: number; splits: Record<string, unknown>[] };

export function replaceReviewCategory(row: Classification, entry: Entry, categoryId: string) {
  if (row.id !== entry.classificationId || row.version !== entry.classificationVersion || !Array.isArray(row.splits) || !row.splits.length)
    throw new Error('The entry changed. Refresh before reviewing it.');
  // Entry.splits is a display projection: it omits every split's tags and all
  // but the first note. Read the owner-protected full row before changing it.
  return row.splits.map((split, index) => index === 0 ? { ...split, categoryId } : { ...split });
}

export async function readReviewClassification(entry: Entry, categoryId: string) {
  const session = await getMoneyOwnerSession();
  const { data, error } = await session.client.from('money_classifications').select('id,version,splits')
    .eq('user_id', session.owner).eq('id', entry.classificationId!).single();
  session.assertCurrent();
  if (error || !data) throw new Error('Could not load the complete entry classification.');
  return replaceReviewCategory(data as Classification, entry, categoryId);
}
