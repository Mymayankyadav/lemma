import { createClient } from '@supabase/supabase-js';
import { LemmaError } from '../api';
import { authGeneration, authOwner, authSignedOut } from '../authBoundary';
import { deviceSessionId } from '../deviceSession';
import { supabasePublishableKey, supabaseUrl } from '../env';

/** A request retains the identity it was authorised for, even while the shared SDK changes accounts. */
export async function getMoneyOwnerSession() {
  const generation = authGeneration();
  if (authSignedOut()) throw new LemmaError('auth', 'Sign in to access your money.');
  const shared = (await import('../live/client')).liveClient();
  const { data: { session }, error } = await shared.auth.getSession();
  if (error || !session || authSignedOut() || generation !== authGeneration() || (authOwner() && authOwner() !== session.user.id)) {
    throw new LemmaError('auth', 'Sign in to access your money.');
  }
  if (!supabaseUrl || !supabasePublishableKey) throw new LemmaError('server', 'Money configuration is missing.');
  const owner = session.user.id;
  const token = session.access_token;
  // No persistent auth storage or refresh callback can substitute another owner's bearer.
  const client = createClient(supabaseUrl, supabasePublishableKey, { accessToken: async () => token });
  const assertCurrent = () => {
    if (authSignedOut() || generation !== authGeneration() || (authOwner() && authOwner() !== owner)) {
      throw new LemmaError('auth', 'The signed-in account changed.');
    }
  };
  assertCurrent();
  return { owner, generation, sessionId: deviceSessionId(token, owner), client, assertCurrent };
}
