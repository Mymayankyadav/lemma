import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useSnackbar, type SwipeAction } from '../../../ui/v8';
import { libraryKey } from './claudePreparation';
import type { LibraryBook, LibraryData } from './model';

export const libraryPlansKey = ['reader-library-plans'];

export function useLibraryRowActions(owner: string | null) {
  const client = useQueryClient();
  const notices = useSnackbar();
  const [marking, setMarking] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(() => new Set());
  const currentLibrary = [...libraryKey, 'live', owner];
  const refreshLibrary = () => client.invalidateQueries({ queryKey: currentLibrary });
  const refreshSources = () => Promise.all([currentLibrary, libraryPlansKey, ['project'], ['projects'], ['home']]
    .map(queryKey => client.invalidateQueries({ queryKey })));

  async function markDone(book: LibraryBook) {
    if (!owner || marking) return;
    setMarking(book.source.id);
    try {
      const { markLibraryBookDone } = await import('./libraryActions');
      await markLibraryBookDone(book, owner);
      notices.show({ message: 'Book marked done' });
    } catch (error) {
      notices.show({ message: error instanceof Error ? error.message : 'Could not mark the book done.' });
    } finally {
      await refreshLibrary();
      setMarking(null);
    }
  }

  function remove(book: LibraryBook): SwipeAction | undefined {
    if (!owner) return;
    const id = book.source.id;
    let receipt: number | null = null;
    return {
      label: 'Remove', icon: <Trash2 size={18}/>, destructive: true, disabled: marking === id,
      undo: {
        message: 'Book removed',
        async apply() {
          setRemoving(current => new Set(current).add(id));
          try {
            const { removeLibraryBook } = await import('./libraryActions');
            receipt = await removeLibraryBook(id, owner);
            client.setQueriesData<LibraryData>({ queryKey: currentLibrary }, data =>
              data && { ...data, sources: data.sources.filter(source => source.id !== id) });
            if (!receipt) notices.show({ message: 'Book removed. Undo is available in History.' });
          } finally {
            await refreshSources();
            setRemoving(current => new Set([...current].filter(source => source !== id)));
          }
        },
        async revert() {
          if (!receipt) return;
          const { undoLibraryRemoval } = await import('./libraryActions');
          await undoLibraryRemoval(receipt, owner);
          await refreshSources();
        },
        onError: error => notices.show({ message: error instanceof Error ? error.message : 'Could not update this book.' }),
      },
    };
  }

  return { markDone, marking, remove, removing };
}
