import {describe, expect, it} from 'vitest';
import {createPlanReadingJournal} from '../../../../src/features/reader/plan/planReadingJournal';

function memoryStorage() {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {entries.set(key, value);},
    removeItem: (key: string) => {entries.delete(key);},
  };
}

const account = '["reader-fixture","session-one"]';
const first = {bookId: 'linear algebra', planId: 'review one', blockId: 'block one', sectionId: 'eigenvalues', layer: 'crash'} as const;

describe('crash plan reading journal', () => {
  it('restores a pending finish on remount and stores only its IDs, layer, and token', () => {
    const storage = memoryStorage();
    const initial = createPlanReadingJournal(storage, () => 'finish-one');
    const finish = {...first, sampleText: 'A synthetic paragraph'};
    const pending = initial.remember(account, finish);

    const reopened = createPlanReadingJournal(storage);
    expect(reopened.list(account, first.bookId)).toEqual([{...first, token: 'finish-one'}]);
    expect([...storage.entries.values()]).toEqual([JSON.stringify({pending: [pending], completed: []})]);
    expect(pending).toEqual({...first, token: 'finish-one'});

    reopened.acknowledge(account, pending);
    expect(initial.list(account, first.bookId)).toEqual([]);
    expect(createPlanReadingJournal(storage).completed(account, first.bookId)).toEqual([pending]);
  });

  it('preserves other plans, books, sessions, and accounts when acknowledging a finish', () => {
    const storage = memoryStorage();
    let nextToken = 0;
    const journal = createPlanReadingJournal(storage, () => String(++nextToken));
    const otherSession = '["reader-fixture","session-two"]';
    const otherAccount = '["other-fixture","session-one"]';
    const finished = journal.remember(account, first);
    const otherPlan = journal.remember(account, {...first, planId: 'review two'});
    const otherBook = journal.remember(account, {...first, bookId: 'analysis'});
    const separateSession = journal.remember(otherSession, first);
    const separateAccount = journal.remember(otherAccount, first);

    journal.acknowledge(otherAccount, finished);
    journal.acknowledge(account, finished);
    expect(journal.list(account, first.bookId)).toEqual([otherPlan]);
    expect(journal.list(account, otherBook.bookId)).toEqual([otherBook]);
    expect(journal.list(otherSession, first.bookId)).toEqual([separateSession]);
    expect(journal.list(otherAccount, first.bookId)).toEqual([separateAccount]);
    expect(journal.completed(account, first.bookId)).toEqual([finished]);
    expect(journal.completed(account, otherBook.bookId)).toEqual([]);
    expect(journal.completed(otherSession, first.bookId)).toEqual([]);
    expect(journal.completed(otherAccount, first.bookId)).toEqual([]);
  });

  it('replaces repeat finishes and ignores acknowledgements for older tokens or different reading targets', () => {
    const storage = memoryStorage();
    const journal = createPlanReadingJournal(storage, () => 'old');
    const old = journal.remember(account, first);
    let nextToken = 0;
    const reopened = createPlanReadingJournal(storage, () => `new-${++nextToken}`);
    const latest = reopened.remember(account, first);
    const otherLayer = reopened.remember(account, {...first, layer: 'original'});

    journal.acknowledge(account, old);
    journal.acknowledge(account, {...latest, sectionId: 'different section'});
    journal.acknowledge(account, {...latest, layer: 'original'});
    expect(journal.list(account, first.bookId)).toEqual([latest, otherLayer]);
    expect(journal.completed(account, first.bookId)).toEqual([]);
    journal.acknowledge(account, latest);
    expect(reopened.list(account, first.bookId)).toEqual([otherLayer]);
    expect(reopened.completed(account, first.bookId)).toEqual([latest]);
  });

  it('keeps independent completed entries for different blocks covering the same section', () => {
    const storage = memoryStorage();
    let nextToken = 0;
    const journal = createPlanReadingJournal(storage, () => String(++nextToken));
    const earlier = journal.remember(account, first);
    const later = journal.remember(account, {...first, blockId: 'block two'});
    journal.acknowledge(account, earlier);
    const reopened = createPlanReadingJournal(storage);
    expect(reopened.completed(account, first.bookId)).toEqual([earlier]);
    expect(reopened.list(account, first.bookId)).toEqual([later]);

    journal.acknowledge(account, later);
    const newest = journal.remember(account, first);
    journal.acknowledge(account, earlier);
    expect(reopened.completed(account, first.bookId)).toEqual([earlier, later]);
    expect(reopened.list(account, first.bookId)).toEqual([newest]);
    journal.acknowledge(account, newest);
    expect(reopened.completed(account, first.bookId)).toEqual([later, newest]);
    expect(reopened.list(account, first.bookId)).toEqual([]);
  });

  it('reports invalid storage data and preserves it for recovery', () => {
    const storage = memoryStorage();
    const journal = createPlanReadingJournal(storage, () => 'finish-one');
    const pending = journal.remember(account, first);
    const [key] = storage.entries.keys();
    const invalid = ['{', JSON.stringify({pending: [null], completed: []}),
      JSON.stringify({pending: [{...pending, layer: 'fiction'}], completed: []}),
      JSON.stringify({pending: [], completed: [{...pending, bookId: 'another book'}]}),
      JSON.stringify({pending: [], completed: [{...pending, blockId: ''}]})];
    for (const raw of invalid) {
      storage.setItem(key, raw);
      expect(() => journal.list(account, first.bookId)).toThrow(/saved crash plan reading journal is invalid/);
      expect(() => journal.completed(account, first.bookId)).toThrow(/saved crash plan reading journal is invalid/);
      expect(() => journal.remember(account, first)).toThrow(/saved crash plan reading journal is invalid/);
      expect(() => journal.acknowledge(account, pending)).toThrow(/saved crash plan reading journal is invalid/);
      expect(storage.getItem(key)).toBe(raw);
    }
  });
});
