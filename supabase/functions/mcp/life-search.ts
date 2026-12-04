import {embedText} from '../embed/model.ts';

type VerifiedLifeGrant = {
  ownerId: string;
  clientId: string;
  grantId: string;
  oauthClientId: string;
  sessionId: string;
};

export type MemorySearchInput = {
  query: string;
  category?: string;
  kinds: readonly ['memory'];
  limit?: number;
};

type MemorySearchResult = {matches: {
  id: string;
  kind: 'memory';
  title: string;
  snippet: string;
  category: string;
}[]};

type LifeSearchDatabase = {
  rpc(name: 'life_search', args: Record<string, unknown>): PromiseLike<{data: unknown; error: unknown}>;
};

/** Called with claims already verified by the Life OAuth gateway. */
export async function searchLifeMemories(
  db: LifeSearchDatabase, grant: VerifiedLifeGrant, requestId: string, input: MemorySearchInput,
  vectorize: (query: string) => Promise<number[]> = embedText,
): Promise<MemorySearchResult | null> {
  const query = input.query.trim();
  const length = Array.from(query).length;
  if (length < 1 || length > 160) throw new Error('Life search requires 1 to 160 characters');
  // Text results remain available while inference is unavailable.
  const embedding = await vectorize(query).catch(() => null);
  const {data, error} = await db.rpc('life_search', {
    p_owner: grant.ownerId,
    p_client: grant.clientId,
    p_grant: grant.grantId,
    p_oauth_client: grant.oauthClientId,
    p_session: grant.sessionId,
    p_request: requestId,
    p_query: query,
    p_embedding: embedding,
    p_category: input.category ?? null,
    p_limit: input.limit ?? 20,
    p_kinds: input.kinds,
  });
  if (error) throw new Error('Life memory search failed');
  return data as MemorySearchResult | null;
}
