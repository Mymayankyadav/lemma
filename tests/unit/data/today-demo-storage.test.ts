import {afterEach, beforeEach, expect, it, vi} from 'vitest';

beforeEach(() => {
  vi.resetModules();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/?demo=1');
});
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

it.each(['absent', 'stale'])('keeps demo Deny, Undo and Stop when storage writes fail with the key %s', async saved => {
  const {changeDemoTodayNeedsYou, demoTodayNeedsYou} = await import('../../../src/data/demo/todayNeedsYou');
  const key = 'lemma.demo.today-needs-you.default';
  if (saved === 'stale') sessionStorage.setItem(key, JSON.stringify({denied: false, stopped: false}));
  const write = Storage.prototype.setItem;
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (name, value) {
    if (this === sessionStorage && name === key) throw new DOMException('Storage is full', 'QuotaExceededError');
    write.call(this, name, value);
  });
  const read = () => demoTodayNeedsYou(true, undefined, false, new Date('2026-12-08T13:00:00Z'));
  const initial = read(), approval = initial.approvals[0].id, drive = initial.drive[0].id;
  expect(changeDemoTodayNeedsYou('deny', approval)).toBe(true);
  expect(read().approvals).toEqual([]);
  expect(changeDemoTodayNeedsYou('undo-deny', approval)).toBe(true);
  expect(read().approvals.map(row => row.id)).toEqual([approval]);
  expect(changeDemoTodayNeedsYou('stop', drive)).toBe(true);
  expect(read().drive).toEqual([]);
  expect(read().approvals).toEqual([]);
  expect(changeDemoTodayNeedsYou('stop', drive)).toBe(false);
  expect(changeDemoTodayNeedsYou('undo-deny', approval)).toBe(false);
  window.history.replaceState({}, '', '/?demo=stress');
  expect(read().drive).toHaveLength(1);
  window.history.replaceState({}, '', '/?demo=1');
  expect(read().drive).toEqual([]);

  storage.mockRestore();
  // A changed or cleared saved copy starts a fresh example, rather than being
  // overwritten by the old tab's pending storage-failure state.
  if (saved === 'stale') sessionStorage.removeItem(key);
  else sessionStorage.setItem(key, JSON.stringify({denied: false, stopped: false}));
  expect(read().drive).toHaveLength(1);
  expect(read().approvals).toHaveLength(1);
});
