import { afterEach, expect, it, vi } from 'vitest';
import { savePassageCard } from '../../../src/features/reader/ask/savePassageCard';

const session = vi.hoisted(() => ({ owner: 'alice', generation: 1, createNote: vi.fn() }));
vi.mock('../../../src/data', () => ({ getApi: () => ({ createNote: session.createNote }) }));
vi.mock('../../../src/data/authBoundary', () => ({
  authOwner: () => session.owner, authGeneration: () => session.generation, authSignedOut: () => false,
}));
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'live' }));

afterEach(() => vi.restoreAllMocks());

it('never resumes a pending card save with the next account, even with a matching Path slug', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const authors: string[] = [];
  let answer: (receipt: { noteNo: number }) => void = () => {};
  session.createNote.mockImplementation(() => {
    authors.push(session.owner);
    return new Promise(resolve => { answer = resolve; });
  });
  const input = { projectSlug: 'same-slug', front: 'Original question', back: 'Private passage', type: 'basic', kind: 'other' } as const;
  const saved = savePassageCard('alice', input);
  const checked = expect(saved).rejects.toMatchObject({ code: 'auth' });
  expect(authors).toEqual(['alice']);

  session.owner = 'bob';
  session.generation++;
  online.mockReturnValue(true);
  answer({ noteNo: 9 });
  await checked;
  await expect(savePassageCard('alice', input)).rejects.toMatchObject({ code: 'auth' });
  expect(session.createNote).toHaveBeenCalledTimes(1);
  expect(authors).toEqual(['alice']);
});
