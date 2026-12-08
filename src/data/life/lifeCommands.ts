import {authGeneration, authSignedOut} from '../authBoundary';
import {liveClient} from '../live/client';

const pending = new Map<string, string>();
let pendingGeneration: number | undefined;

export function lifeAccountGuard() {
  const generation = authGeneration();
  return () => {
    if (authSignedOut() || generation !== authGeneration()) throw new Error('The signed-in account changed.');
  };
}

/** Reuse the same receipt after an ambiguous network failure. */
export async function runLifeCommand(name: string, fields: Record<string, unknown>, verify: () => void) {
  verify();
  const generation = authGeneration();
  if (pendingGeneration !== generation) {
    pending.clear();
    pendingGeneration = generation;
  }
  const key = JSON.stringify([name, fields]);
  const operationId = pending.get(key) ?? crypto.randomUUID();
  pending.set(key, operationId);
  const result = await liveClient().rpc(name, {p: {operationId, ...fields}});
  verify();
  if (!result.error || (result.status >= 400 && result.status < 500)) pending.delete(key);
  return result;
}
