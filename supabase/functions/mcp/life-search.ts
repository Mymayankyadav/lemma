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
): Promise<MemorySearchResult | null> {
  const {data, error} = await db.rpc('life_search', {
    p_owner: grant.ownerId,
    p_client: grant.clientId,
    p_grant: grant.grantId,
    p_oauth_client: grant.oauthClientId,
    p_session: grant.sessionId,
    p_request: requestId,
    p_query: input.query,
    p_category: input.category ?? null,
    p_limit: input.limit ?? 20,
    p_kinds: input.kinds,
  });
  if (error) throw new Error('Life memory search failed');
  return data as MemorySearchResult | null;
}
