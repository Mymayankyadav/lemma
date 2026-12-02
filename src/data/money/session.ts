import { createClient } from '@supabase/supabase-js';
import { LemmaError } from '../api';
import { authGeneration, authOwner, authSignedOut } from '../authBoundary';
import { deviceSessionId, readDeviceSession } from '../deviceSession';
import { supabasePublishableKey, supabaseUrl } from '../env';

export function moneySessionKey(): string | null {
  const owner = authOwner();
  const stored = readDeviceSession();
  if (!owner || stored && stored.ownerId !== owner) return null;
  return `${authGeneration()}/${owner}/${stored?.sessionId ?? ''}`;
}

/** A request retains the identity it was authorised for, even while the shared SDK changes accounts. */
export async function getMoneyOwnerSession() {
  const generation = authGeneration();
  const started = readDeviceSession();
  if (authSignedOut()) throw new LemmaError('auth', 'Sign in to access your money.');
  const shared = (await import('../live/client')).liveClient();
  const { data: { session }, error } = await shared.auth.getSession();
  if (error || !session || authSignedOut() || generation !== authGeneration() || (authOwner() && authOwner() !== session.user.id)) {
    throw new LemmaError('auth', 'Sign in to access your money.');
  }
  if (!supabaseUrl || !supabasePublishableKey) throw new LemmaError('server', 'Money configuration is missing.');
  const owner = session.user.id;
  const token = session.access_token;
  const sessionId = deviceSessionId(token, owner);
  const stored = readDeviceSession();
  const matches = (binding: ReturnType<typeof readDeviceSession>) => binding?.ownerId === owner && binding.sessionId === sessionId;
  if (started && !matches(started) || stored && !matches(stored)) throw new LemmaError('auth', 'The signed-in account changed.');
  // No persistent auth storage or refresh callback can substitute another owner's bearer.
  const client = createClient(supabaseUrl, supabasePublishableKey, { accessToken: async () => token });
  const assertCurrent = () => {
    const latest = readDeviceSession();
    if (authSignedOut() || generation !== authGeneration() || (authOwner() && authOwner() !== owner) ||
      ((started || stored || latest) && !matches(latest))) {
      throw new LemmaError('auth', 'The signed-in account changed.');
    }
  };
  assertCurrent();
  return { owner, generation, sessionId, client, assertCurrent };
}
