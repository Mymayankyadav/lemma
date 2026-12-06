import {describe, expect, it} from 'vitest';
import {createPlanReadingJournal, createSharedPlanReading} from '../../../../src/features/reader/plan/planReadingJournal';

function memoryStorage() {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {entries.set(key, value);},
    removeItem: (key: string) => {entries.delete(key);},
    key: (index: number) => [...entries.keys()][index] ?? null,
    get length() {return entries.size;},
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

  it('keeps finishes in memory when storage access is blocked and persists them when access returns', () => {
    const backing = memoryStorage();
    let blocked = true;
    function assertAccess() {
      if (blocked) throw new DOMException('Storage is blocked', 'SecurityError');
    }
    const storage = {
      getItem(key: string) {assertAccess(); return backing.getItem(key);},
      setItem(key: string, value: string) {assertAccess(); backing.setItem(key, value);},
      removeItem(key: string) {assertAccess(); backing.removeItem(key);},
    };
    const journal = createPlanReadingJournal(storage, () => 'finish-one');
    const pending = journal.remember(account, first);
    expect(journal.list(account, first.bookId)).toEqual([pending]);
    expect(backing.entries.size).toBe(0);
    journal.acknowledge(account, pending);
    expect(journal.list(account, first.bookId)).toEqual([]);
    expect(journal.completed(account, first.bookId)).toEqual([pending]);

    blocked = false;
    expect(journal.completed(account, first.bookId)).toEqual([pending]);
    const reopened = createPlanReadingJournal(storage);
    expect(reopened.completed(account, first.bookId)).toEqual([pending]);
    blocked = true;
    expect(reopened.completed(account, first.bookId)).toEqual([pending]);
  });

  it('preserves a newer in-memory finish across failed writes and readable stale storage', () => {
    const backing = memoryStorage();
    let quotaFull = false;
    const storage = {...backing, setItem(key: string, value: string) {
      if (quotaFull) throw new DOMException('Storage is full', 'QuotaExceededError');
      backing.setItem(key, value);
    }};
    let nextToken = 0;
    const journal = createPlanReadingJournal(storage, () => String(++nextToken));
    journal.remember(account, first);
    const [[storageKey, previous]] = backing.entries;
    quotaFull = true;
    const latest = journal.remember(account, first);
    expect(backing.getItem(storageKey)).toBe(previous);
    expect(journal.list(account, first.bookId)).toEqual([latest]);
    journal.acknowledge(account, latest, 'resolved block');
    const finished = {...latest, resolvedBlockId: 'resolved block'};
    expect(journal.list(account, first.bookId)).toEqual([]);
    expect(journal.completed(account, first.bookId)).toEqual([finished]);
    expect(backing.getItem(storageKey)).toBe(previous);

    backing.setItem(storageKey, '{');
    expect(() => journal.completed(account, first.bookId)).toThrow(/saved crash plan reading journal is invalid/);
    expect(backing.getItem(storageKey)).toBe('{');
    backing.setItem(storageKey, previous);
    quotaFull = false;
    expect(journal.completed(account, first.bookId)).toEqual([finished]);
    expect(createPlanReadingJournal(storage).completed(account, first.bookId)).toEqual([finished]);
  });

  it('persists the resolved block under the original reading tuple and ignores older tokens', () => {
    const storage = memoryStorage();
    let nextToken = 0;
    const journal = createPlanReadingJournal(storage, () => String(++nextToken));
    const old = journal.remember(account, first);
    const latest = journal.remember(account, first);
    journal.acknowledge(account, old, 'unrelated block');
    expect(journal.list(account, first.bookId)).toEqual([latest]);
    expect(journal.completed(account, first.bookId)).toEqual([]);
    journal.acknowledge(account, latest, 'resolved block');

    const reopened = createPlanReadingJournal(storage);
    expect(reopened.list(account, first.bookId)).toEqual([]);
    expect(reopened.completed(account, first.bookId)).toEqual([{...latest, resolvedBlockId: 'resolved block'}]);
    const separate = journal.remember(account, {...first, blockId: 'resolved block'});
    journal.acknowledge(account, separate);
    const repeated = journal.remember(account, first);
    journal.acknowledge(account, repeated, 'resolved block');
    expect(reopened.completed(account, first.bookId)).toEqual([separate, {...repeated, resolvedBlockId: 'resolved block'}]);
  });

  it('restores a pre-dispatch block binding across reload, a new token, and a layer change', () => {
    const storage = memoryStorage();
    const original = {...first, layer: 'original'} as const;
    const journal = createPlanReadingJournal(storage, () => 'before-dispatch');
    const earlier = journal.remember(account, original);
    journal.bind(account, earlier, 'resolved block');

    let nextToken = 0;
    const reopened = createPlanReadingJournal(storage, () => `after-reload-${++nextToken}`);
    expect(reopened.boundBlock(account, original)).toBe('resolved block');
    expect(reopened.list(account, first.bookId)).toEqual([{...earlier, resolvedBlockId: 'resolved block'}]);
    const replacement = reopened.remember(account, original);
    const alternateLayer = reopened.remember(account, first);
    const bound = {...original, resolvedBlockId: 'resolved block'};
    expect(replacement).toEqual({...bound, token: 'after-reload-1'});
    expect(alternateLayer).toEqual({...bound, layer: 'crash', token: 'after-reload-2'});
    reopened.bind(account, alternateLayer, 'later review');
    expect(createPlanReadingJournal(storage).list(account, first.bookId)).toEqual([replacement, alternateLayer]);
    expect(reopened.completed(account, first.bookId)).toEqual([]);
  });

  it('discards only the matching pending token and keeps any existing completion', () => {
    const storage = memoryStorage();
    let nextToken = 0;
    const journal = createPlanReadingJournal(storage, () => String(++nextToken));
    const finished = journal.remember(account, first);
    journal.acknowledge(account, finished, 'resolved block');
    const older = journal.remember(account, first);
    const pending = journal.remember(account, first);
    const differentBlock = journal.remember(account, {...first, blockId: 'independent block'});

    journal.discard(account, older);
    journal.discard(account, {...pending, blockId: 'independent block'});
    expect(journal.list(account, first.bookId)).toEqual([pending, differentBlock]);
    journal.discard(account, pending);
    const reopened = createPlanReadingJournal(storage);
    expect(reopened.list(account, first.bookId)).toEqual([differentBlock]);
    expect(reopened.completed(account, first.bookId)).toEqual([{...finished, resolvedBlockId: 'resolved block'}]);
  });

  it('persists elapsed deltas separately from completion and never adds time during retry acknowledgement', () => {
    const storage = memoryStorage();
    const journal = createPlanReadingJournal(storage, () => 'finish-token');
    journal.observe(account, first, 120);
    journal.observe(account, first, 180);
    expect(journal.list(account, first.bookId)).toEqual([]);
    expect(journal.completed(account, first.bookId)).toEqual([]);
    const pending = journal.remember(account, first, 15);
    journal.bind(account, pending, 'resolved block');
    journal.acknowledge(account, pending, 'resolved block');
    journal.acknowledge(account, pending, 'resolved block');
    const reopened = createPlanReadingJournal(storage);
    expect(reopened.elapsed(account, first.bookId)).toEqual([{...first, seconds: 315, resolvedBlockId: 'resolved block'}]);
    reopened.observe(account, {...first, blockId: 'later review'}, 60);
    expect(reopened.elapsed(account, first.bookId)).toEqual([
      {...first, seconds: 315, resolvedBlockId: 'resolved block'}, {...first, blockId: 'later review', seconds: 60},
    ]);
  });

  it('accepts a null origin but requires a resolved block before storing its completion', () => {
    const storage = memoryStorage();
    const journal = createPlanReadingJournal(storage, () => 'unbound-token');
    const unbound = {...first, blockId: null};
    const pending = journal.remember(account, unbound, 60);
    expect(createPlanReadingJournal(storage).list(account, first.bookId)).toEqual([pending]);
    expect(() => journal.acknowledge(account, pending)).toThrow(/reading finish is invalid/);
    journal.bind(account, pending, 'actual block');
    journal.acknowledge(account, pending, 'actual block');
    const reopened = createPlanReadingJournal(storage);
    expect(reopened.completed(account, first.bookId)).toEqual([{...pending, resolvedBlockId: 'actual block'}]);
    expect(reopened.elapsed(account, first.bookId)).toEqual([{...unbound, seconds: 60, resolvedBlockId: 'actual block'}]);
  });

  it('restores an exact issued reading update and settles only its operation and intent', () => {
    const storage = memoryStorage();
    const journal = createPlanReadingJournal(storage, () => 'older-token');
    const intent = journal.remember(account, first);
    const blocks = [{id: first.blockId, section_ids: [first.sectionId], title: 'Eigenvalues', minutes: 10, state: 'done' as const}];
    const issued = {intent, blockId: first.blockId, operationId: 'older-operation', expectedVersion: 7, blocks};
    journal.stageReadingUpdate(account, issued);
    blocks[0].title = 'A changed title';

    const reopened = createPlanReadingJournal(storage, () => 'newer-token');
    const restored = reopened.readingUpdate(account, first.bookId, first.planId)!;
    expect(restored).toEqual({...issued, blocks: [{...blocks[0], title: 'Eigenvalues'}]});
    expect(reopened.readingUpdate('another account', first.bookId, first.planId)).toBeUndefined();
    expect(reopened.readingUpdate(account, first.bookId, 'another plan')).toBeUndefined();
    const newer = reopened.remember(account, first);
    reopened.settleReadingUpdate(account, {...restored, intent: newer}, true);
    reopened.settleReadingUpdate(account, {...restored, operationId: 'unrelated'}, true);
    expect(reopened.readingUpdate(account, first.bookId, first.planId)).toEqual(restored);

    reopened.settleReadingUpdate(account, restored, true);
    expect(reopened.readingUpdate(account, first.bookId, first.planId)).toBeUndefined();
    expect(reopened.list(account, first.bookId)).toEqual([newer]);
    expect(reopened.completed(account, first.bookId)).toEqual([]);

    const next = {...restored, intent: newer, expectedVersion: 10, operationId: 'newer-operation'};
    reopened.stageReadingUpdate(account, next);
    journal.settleReadingUpdate(account, restored, true);
    expect(reopened.readingUpdate(account, first.bookId, first.planId)).toEqual(next);
    reopened.settleReadingUpdate(account, next, true);
    expect(reopened.list(account, first.bookId)).toEqual([]);
    expect(reopened.completed(account, first.bookId)).toEqual([{...newer, resolvedBlockId: first.blockId}]);
  });

  it('retains a reading intent after its exact issued update has a version conflict', () => {
    const storage = memoryStorage();
    const journal = createPlanReadingJournal(storage, () => 'finish-token');
    const intent = journal.remember(account, first);
    const update = {intent, blockId: first.blockId, operationId: 'attempt', expectedVersion: 7,
      blocks: [{id: first.blockId, section_ids: [first.sectionId], title: 'Eigenvalues', minutes: 10, state: 'done' as const}]};
    journal.stageReadingUpdate(account, update);
    const reopened = createPlanReadingJournal(storage);
    reopened.settleReadingUpdate(account, update, false);
    expect(reopened.readingUpdate(account, first.bookId, first.planId)).toBeUndefined();
    expect(reopened.list(account, first.bookId)).toEqual([intent]);
    expect(reopened.completed(account, first.bookId)).toEqual([]);

    const rebased = {...update, expectedVersion: 12, operationId: 'rebased-attempt'};
    reopened.stageReadingUpdate(account, rebased);
    expect(createPlanReadingJournal(storage).readingUpdate(account, first.bookId, first.planId)).toEqual(rebased);
  });

  it('reports invalid storage data and preserves it for recovery', () => {
    const storage = memoryStorage();
    const journal = createPlanReadingJournal(storage, () => 'finish-one');
    const pending = journal.remember(account, first);
    const [key] = storage.entries.keys();
    const invalid = ['{', JSON.stringify({pending: [null], completed: []}),
      JSON.stringify({pending: [{...pending, layer: 'fiction'}], completed: []}),
      JSON.stringify({pending: [], completed: [{...pending, bookId: 'another book'}]}),
      JSON.stringify({pending: [], completed: [{...pending, blockId: ''}]}),
      JSON.stringify({pending: [], completed: [{...pending, resolvedBlockId: ''}]}),
      JSON.stringify({pending: [], completed: [{...pending, unexpected: 'another key'}]}),
      JSON.stringify({pending: [pending], completed: [], updates: [{
        intent: {...pending, bookId: 'another book'}, blockId: first.blockId, operationId: 'attempt', expectedVersion: 7,
        blocks: [{id: first.blockId, section_ids: [first.sectionId], title: 'Eigenvalues', minutes: 10, state: 'done'}],
      }]})];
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

describe('shared crash plan reading records', () => {
  it('combines independent tab clocks and section finishes without sharing them with another owner', () => {
    const storage = memoryStorage();
    const tabA = createSharedPlanReading(storage, () => 'tab-a');
    const tabB = createSharedPlanReading(storage, () => 'tab-b');
    const second = {...first, sectionId: 'second section'};

    tabA.observe(account, first, 20);
    tabB.observe(account, first, 30);
    tabA.observe(account, first, 40);
    tabA.finish(account, first.bookId, first);
    tabB.finish(account, second.bookId, second);

    const reopened = createSharedPlanReading(storage);
    expect(reopened.elapsed(account, first.bookId).map(row => row.seconds).sort((a, b) => a - b)).toEqual([30, 60]);
    expect(reopened.completed(account, first.bookId).map(row => row.sectionId)).toEqual([first.sectionId, second.sectionId]);
    expect(reopened.completed('another owner', first.bookId)).toEqual([]);
    expect(reopened.elapsed('another owner', first.bookId)).toEqual([]);
  });

  it('preserves a confirmed replacement after replay and clears a rejected staged replacement', () => {
    const storage = memoryStorage();
    const journal = createSharedPlanReading(storage);
    const replacement = {planId: first.planId, previousBlockId: first.blockId, sectionId: first.sectionId,
      blockId: 'new singleton', previousVersion: 7, expected: 'saved schedule'};
    journal.stage(account, first.bookId, replacement);
    expect(journal.replacements(account, first.bookId)).toEqual([replacement]);
    journal.discard(account, first.bookId, replacement);
    expect(createSharedPlanReading(storage).replacements(account, first.bookId)).toEqual([]);

    journal.stage(account, first.bookId, replacement);
    journal.confirm(account, first.bookId, replacement);
    const reopened = createSharedPlanReading(storage);
    reopened.stage(account, first.bookId, replacement);
    reopened.discard(account, first.bookId, replacement);
    expect(reopened.replacements(account, first.bookId)).toEqual([{...replacement, confirmed: true}]);
  });
});
