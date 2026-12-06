// @vitest-environment node
import {describe, expect, it, vi} from 'vitest';
import {handleEmbed} from '../../supabase/functions/embed/handler';
import {embedText, EMBEDDING_DIMENSIONS} from '../../supabase/functions/embed/model';
import {searchLifeMemories} from '../../supabase/functions/mcp/life-search';

const secret = 'synthetic-worker-secret-test-value';
const reference = {
  id: 'b46f21a6-dd8d-4d45-9246-164cdb5fed6d',
  user_id: '8173a712-e3e6-4934-a7ef-fd192465c136',
  revision: 'a'.repeat(64),
};
const vector = [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)];
const webhook = (record: typeof reference, key = secret, table = 'memories') =>
  new Request('https://example.test/functions/v1/embed', {method: 'POST', body: JSON.stringify({schema: 'public', table, record}),
    headers: {'x-lemma-embed-secret': key, 'content-type': 'application/json'}});

describe('memory embedding worker', () => {
  it('passes the precise queued text into normalized gte-small inference and stores the fixed vector', async () => {
    const model = {run: vi.fn(async () => Float32Array.from(vector))};
    const load = vi.fn(async () => 'Limit\nA fixed memory');
    const save = vi.fn(async () => true);
    const result = await handleEmbed(webhook(reference), {secret, load, save, embed: text => embedText(text, model)});
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({stored: true});
    expect(load).toHaveBeenCalledWith(reference);
    expect(model.run).toHaveBeenCalledWith('Limit\nA fixed memory', {mean_pool: true, normalize: true});
    expect(save).toHaveBeenCalledWith(reference, vector);
  });

  it('rejects a missing secret and non-memory input before accessing rows', async () => {
    const load = vi.fn(async () => null);
    const deps = {secret, load, save: vi.fn(), embed: vi.fn()};
    expect((await handleEmbed(webhook(reference, ''), deps)).status).toBe(401);
    expect((await handleEmbed(webhook(reference, secret, 'life_mail_messages'), deps)).status).toBe(400);
    expect(load).not.toHaveBeenCalled();
  });

  it('skips expired revisions and refuses invalid model output', async () => {
    const embed = vi.fn();
    const save = vi.fn();
    const stale = await handleEmbed(webhook(reference), {secret, load: async () => null, save, embed});
    expect(await stale.json()).toEqual({stored: false});
    expect(embed).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    await expect(embedText('memory', {run: async () => [1, NaN]})).rejects.toThrow('invalid vector');
    await expect(embedText('memory', {run: async () => vector.map(() => 0)})).rejects.toThrow('invalid vector');
  });

  it('passes the query vector and the category filter, with a lexical fallback on inference failure', async () => {
    const db = {rpc: vi.fn(async () => ({data: {matches: []}, error: null}))};
    const grant = {ownerId: 'owner', clientId: 'client', grantId: 'grant', oauthClientId: 'oauth', sessionId: 'session'};
    const input = {query: ' limit ', category: 'study', kinds: ['memory']} as const;
    await searchLifeMemories(db, grant, 'request', input, async () => vector);
    expect(db.rpc).toHaveBeenLastCalledWith('life_search', expect.objectContaining({
      p_query: 'limit', p_category: 'study', p_embedding: vector, p_kinds: ['memory'], p_request: 'request',
    }));
    await searchLifeMemories(db, grant, 'retry', input, async () => {throw new Error('unavailable');});
    expect(db.rpc).toHaveBeenLastCalledWith('life_search', expect.objectContaining({p_embedding: null}));
  });
});
