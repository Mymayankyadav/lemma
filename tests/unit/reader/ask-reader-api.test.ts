import { afterEach, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import { readCitationPages, undoReadAlong, writeReaderCommand } from '../../../src/features/reader/ask/readerApi';

const sdk = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('../../../src/data/live/client', () => ({ liveClient: () => ({ auth: sdk }) }));
vi.mock('../../../src/data/env', () => ({
  supabaseUrl: 'https://reader.test',
  supabasePublishableKey: 'test-public-key',
}));

const owner = '9c000000-0000-4000-8000-000000000001';
const storageKey = 'sb-reader-auth-token';

function saveSession(sessionId: string) {
  const session = {
    user: { id: owner },
    access_token: 'test.' + btoa(JSON.stringify({ sub: owner, session_id: sessionId })) + '.test',
  };
  localStorage.setItem(storageKey, JSON.stringify(session));
  return { data: { session }, error: null };
}

afterEach(() => {
  localStorage.removeItem(storageKey);
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  ['quick-check answer', () => writeReaderCommand(owner, {
    operationId: 'save', resource: 'reader_check_answers', operation: 'answer', expectedVersion: 0,
    target: { source_id: 'book', check_id: 'check', question_id: 'question' }, patch: { answer: 'A' },
  })],
  ['read-along undo', () => undoReadAlong(owner, 4)],
  ['original citation pages', () => readCitationPages(owner, 'book', new AbortController().signal)],
] as const)('blocks a pending %s after the device switches sessions for the same owner', async (_label, perform) => {
  publishAuth({ id: owner });
  saveSession('9c000000-0000-4000-8000-000000000002');
  let complete!: (result: ReturnType<typeof saveSession>) => void;
  sdk.getSession.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  const dispatch = vi.fn();
  vi.stubGlobal('fetch', dispatch);

  const pending = perform();
  complete(saveSession('9c000000-0000-4000-8000-000000000003'));
  await expect(pending).rejects.toMatchObject({ code: 'auth' });
  expect(dispatch).not.toHaveBeenCalled();
});
