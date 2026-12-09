// @vitest-environment jsdom

import {beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../src/data/authBoundary';
import {applySavedMemoryChange, loadMemories} from '../../src/features/life/memory/memories';
import {applyCollectionChange, listCollections, type Collection} from '../../src/features/life/web/collections';

const {from, query, rpc} = vi.hoisted(() => {
  const query = {select: vi.fn().mockReturnThis(), ilike: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn()};
  return {from: vi.fn(() => query), query, rpc: vi.fn()};
});
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from, rpc})}));

const collection: Collection = {
  id: 'reading-order', title: 'Reading order',
  rows: [
    {position: 1, title: 'First', url: null, note: 'Read twice', data: {pages: 9007199254740994}, number_text: {pages: '9007199254740993.125000'}},
    {position: 3, title: 'Second', url: 'https://reading.lemma.test/two', note: 'Read once'},
    {position: 7, title: 'Third', url: null, note: 'Save for Friday'},
  ],
};
const originalMemory = {
  id: 'saved-note', title: 'Saved note', body: 'Keep the original words.', category_id: 'study', source_label: 'From browsing',
};
const version = '2026-11-02T09:00:00.123456+00:00';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('lemma.example.life-collections.v1', JSON.stringify([collection]));
  localStorage.setItem('lemma.example.life-memories.v1', JSON.stringify({
    categories: [{id: 'study', label: 'Study', chat_readable: false}], memories: [originalMemory],
  }));
  vi.clearAllMocks();
  publishAuth(null);
});

describe('Saved Life memory changes', () => {
  it('filters live collection titles literally before pagination and leaves the legacy request unchanged', async () => {
    query.range.mockResolvedValue({data: [], error: null});
    await listCollections(false, 20, true, '  50%_notes  ');
    expect(query.ilike).toHaveBeenCalledWith('title', '%50\\%\\_notes%');
    expect(query.range).toHaveBeenCalledWith(20, 40);
    expect(query.ilike.mock.invocationCallOrder[0]).toBeLessThan(query.range.mock.invocationCallOrder[0]);
    query.ilike.mockClear();
    await listCollections(false, 0, false, 'Ignored in legacy');
    expect(query.ilike).not.toHaveBeenCalled();
  });

  it('persists edited wording and category and restores the full visible record on Undo', async () => {
    const [prior] = await loadMemories(true, 0, true);
    const edit = await applySavedMemoryChange(true, prior,
      {type: 'edit', title: '  New title  ', body: ' New wording. ', categoryId: null});
    const [saved] = await loadMemories(true, 0, true);
    expect(saved).toMatchObject({
      id: prior.id, title: 'New title', body: 'New wording.', category_id: null, source_label: prior.source_label,
    });
    expect(saved.updated_at).toBeDefined();
    await expect(applySavedMemoryChange(true, prior, {type: 'delete'})).rejects.toThrow('has changed');
    await edit.undo();
    expect(await loadMemories(true, 0, true)).toEqual([prior]);
    const deletion = await applySavedMemoryChange(true, prior, {type: 'delete'});
    expect(await loadMemories(true, 0, true)).toEqual([]);
    await deletion.undo();
    expect(await loadMemories(true, 0, true)).toEqual([prior]);
  });

  it('refuses an older Undo while newer saved wording is present', async () => {
    const first = await applySavedMemoryChange(true, originalMemory, {type: 'edit', title: 'First', body: 'First wording.', categoryId: 'study'});
    const [current] = await loadMemories(true, 0, true);
    const second = await applySavedMemoryChange(true, current, {type: 'edit', title: 'Second', body: 'New wording.', categoryId: null});
    await expect(first.undo()).rejects.toThrow('has changed');
    expect(await loadMemories(true, 0, true)).toEqual([expect.objectContaining({title: 'Second', body: 'New wording.'})]);
    await second.undo();
    await first.undo();
    expect(await loadMemories(true, 0, true)).toEqual([originalMemory]);
  });

  it('reads the live revision only for v8 and reuses the same command after an ambiguous result', async () => {
    publishAuth({id: 'signed-in-owner'});
    const live = {...originalMemory, updated_at: version};
    query.range.mockResolvedValue({data: [live], error: null});
    expect(await loadMemories(false, 0, true)).toEqual([live]);
    expect(query.select).toHaveBeenLastCalledWith('id,category_id,title,body,source_label,updated_at');
    await loadMemories(false, 0);
    expect(query.select).toHaveBeenLastCalledWith('id,category_id,title,body,source_label');
    rpc.mockResolvedValueOnce({error: {message: 'Fetch failed'}, status: 0})
      .mockResolvedValueOnce({data: {status: 'applied', operationId: 'memory-operation'}, error: null, status: 200})
      .mockResolvedValueOnce({data: true, error: null, status: 200});
    await expect(applySavedMemoryChange(false, live, {type: 'delete'})).rejects.toThrow('before this change was confirmed');
    const deletion = await applySavedMemoryChange(false, live, {type: 'delete'});
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(rpc.mock.calls[1]).toEqual(['life_memory_change', {p: {operationId: expect.any(String),
      id: live.id, version, change: 'delete'}}]);
    await deletion.undo();
    expect(rpc).toHaveBeenLastCalledWith('life_undo_saved_change', {p_operation_id: 'memory-operation'});
    publishAuth({id: 'different-owner'});
    await expect(deletion.undo()).rejects.toThrow('account changed');
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});

describe('Life collection changes', () => {
  it('removes a slot, restores the exact reference on Undo, and reorders the existing slots', async () => {
    const [original] = await listCollections(true, 0, true);
    expect(original.version).toBe(1);
    const removal = await applyCollectionChange(true, original, {type: 'remove', position: 3});
    const [removed] = await listCollections(true, 0, true);
    expect(removed.rows).toEqual([original.rows[0], original.rows[2]]);
    await removal.undo();
    const [restored] = await listCollections(true, 0, true);
    expect(restored.rows).toEqual(original.rows);
    const moved = await applyCollectionChange(true, restored, {type: 'move', position: 1, toPosition: 7});
    const [reordered] = await listCollections(true, 0, true);
    expect(reordered.rows).toEqual([
      {...original.rows[1], position: 1}, {...original.rows[2], position: 3}, {...original.rows[0], position: 7},
    ]);
    await moved.undo();
    expect((await listCollections(true, 0, true))[0].rows).toEqual(original.rows);
  });

  it('refuses a stale change and an older removal Undo after the remaining references moved', async () => {
    const [original] = await listCollections(true, 0, true);
    const removal = await applyCollectionChange(true, original, {type: 'remove', position: 3});
    await expect(applyCollectionChange(true, original, {type: 'move', position: 7, toPosition: 1})).rejects.toThrow('has changed');
    const [removed] = await listCollections(true, 0, true);
    await applyCollectionChange(true, removed, {type: 'move', position: 7, toPosition: 1});
    await expect(removal.undo()).rejects.toThrow('has changed');
    expect((await listCollections(true, 0, true))[0].rows.map(row => [row.position, row.title]))
      .toEqual([[1, 'Third'], [7, 'First']]);
  });

  it('adds the indexed web reference using declared types and undoes only the appended row', async () => {
    localStorage.setItem('lemma.example.life-collections.v1', JSON.stringify([{...collection,
      columns: [{key: 'title', name: 'Title', type: 'text'}, {key: 'source', name: 'Source', type: 'url'},
        {key: 'pages', name: 'Pages', type: 'number'}, {key: 'read', name: 'Read', type: 'boolean'}]}]));
    const [original] = await listCollections(true, 0, true);
    const addition = await applyCollectionChange(true, original, {type: 'add', sourceId: 'paper'});
    const [saved] = await listCollections(true, 0, true);
    expect(saved.rows).toHaveLength(4);
    expect(saved.rows[3]).toMatchObject({position: 8, title: 'Notes on compact spaces', url: 'https://arxiv.org/abs/0000.01234',
      data: {title: 'Notes on compact spaces', source: 'https://arxiv.org/abs/0000.01234', pages: null, read: null}});
    await expect(applyCollectionChange(true, original, {type: 'add', sourceId: 'paper'})).rejects.toThrow('has changed');
    await addition.undo();
    expect((await listCollections(true, 0, true))[0].rows).toEqual(original.rows);
  });

  it('sends the live version and stored slots through the owner-free collection command', async () => {
    publishAuth({id: 'signed-in-owner'});
    const live = {...collection, version: 7};
    query.range.mockResolvedValue({data: [live], error: null});
    expect(await listCollections(false, 0, true)).toEqual([live]);
    expect(query.select).toHaveBeenLastCalledWith(expect.stringContaining('columns,version,rows:'));
    await listCollections(false, 0);
    expect(query.select).toHaveBeenLastCalledWith(expect.stringContaining('columns,rows:'));
    rpc.mockResolvedValueOnce({data: {status: 'applied', operationId: 'collection-operation'}, error: null, status: 200})
      .mockResolvedValueOnce({data: true, error: null, status: 200});
    const moved = await applyCollectionChange(false, live, {type: 'move', position: 1, toPosition: 7});
    expect(rpc).toHaveBeenLastCalledWith('life_collection_change', {p: {operationId: expect.any(String),
      id: live.id, version: 7, change: 'move', position: 1, toPosition: 7}});
    await moved.undo();
    expect(rpc).toHaveBeenLastCalledWith('life_undo_saved_change', {p_operation_id: 'collection-operation'});
  });
});
