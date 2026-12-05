export type VerifyUserToken = (token: string) => Promise<{ id: string } | null>;

type AppSession = { status: 200; userId: string } | { status: 401 | 403 };

// Verify the exact bearer token with Supabase Auth before inspecting its claims.
// getUser returns the user, but it does not return the token's OAuth provenance.
export async function verifyAppSession(token: string, verifyUser: VerifyUserToken): Promise<AppSession> {
  const user = await verifyUser(token);
  if (typeof user?.id !== 'string' || !user.id) return { status: 401 };

  try {
    const parts = token.split('.');
    if (parts.length !== 3) return { status: 401 };
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(payload), char => char.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as {
      role?: unknown;
      sub?: unknown;
    } | null;
    if (claims?.role !== 'authenticated' || claims.sub !== user.id) return { status: 401 };
    if (Object.hasOwn(claims, 'client_id')) return { status: 403 };
    return { status: 200, userId: user.id };
  } catch {
    return { status: 401 };
  }
}
