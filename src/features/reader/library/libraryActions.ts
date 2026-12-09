import { getApi, LemmaError } from '../../../data';
import { reader } from '../../../data/reader';
import { liveReader } from '../shared/liveReader';
import { libraryOwner } from './live';
import type { LibraryBook } from './model';

async function ownerFor(expectedOwner: string) {
  const context = await libraryOwner();
  if (context.userId !== expectedOwner) throw new LemmaError('auth', 'The signed-in account changed.');
  return context;
}

export async function markLibraryBookDone(book: LibraryBook, expectedOwner: string) {
  const { verify } = await ownerFor(expectedOwner);
  for (let offset = 0; offset < book.unreadSections.length; offset += 6) {
    verify();
    const batch = await Promise.allSettled(book.unreadSections.slice(offset, offset + 6).map(section =>
      liveReader.saveProgress(book.source.id, { sectionId: section.id, layer: book.currentLayer, seconds: 0, finished: true }, expectedOwner)));
    if (batch.some(result => result.status === 'rejected')) throw new Error('Could not mark every section done. Try again.');
  }
  verify();
}

export async function removeLibraryBook(id: string, expectedOwner: string) {
  const { db, userId, verify } = await ownerFor(expectedOwner);
  async function latestRemoval(after?: string) {
    const query = db.from('action_changes').select('number:action_no::text,actions!inner(user_id)')
      .eq('actions.user_id', userId).eq('table_name', 'sources').eq('row_pk', JSON.stringify({ id })).eq('op', 'delete');
    if (after !== undefined) query.gt('action_no', after);
    const result = await query.order('action_no', { ascending: false }).limit(after === undefined ? 1 : 2);
    verify();
    if (result.error) throw result.error;
    return result.data as { number: string }[];
  }
  const [before] = await latestRemoval();
  verify();
  await getApi().deleteSource(id);
  try {
    const writes = await latestRemoval(before?.number ?? '0');
    const action = Number(writes[0]?.number);
    if (writes.length === 1 && Number.isSafeInteger(action) && action > 0) return action;
  } catch { /* The deletion is already committed. History can recover it. */ }
  return null;
}

export async function undoLibraryRemoval(action: number, expectedOwner: string) {
  const { verify } = await ownerFor(expectedOwner);
  verify();
  await reader.undo(action);
  verify();
}
