import {authGeneration, authSignedOut} from '../authBoundary';
import {liveClient} from '../live/client';

const pending = new Map<string, string>();
let pendingGeneration: number | undefined;

export class LifeUnconfirmedCommand extends Error {
  constructor() {super('The connection ended before this change was confirmed. Retry to check it.');}
}

function pendingKey(name: string, fields: Record<string, unknown>) {
  const generation = authGeneration();
  if (pendingGeneration !== generation) {
    pending.clear();
    pendingGeneration = generation;
  }
  return JSON.stringify([name, fields]);
}

export function hasPendingLifeCommand(name: string, fields: Record<string, unknown>) {
  return pending.has(pendingKey(name, fields));
}

export function lifeAccountGuard() {
  const generation = authGeneration();
  return () => {
    if (authSignedOut() || generation !== authGeneration()) throw new Error('The signed-in account changed.');
  };
}

/** Reuse the same receipt after an ambiguous network failure. */
export async function runLifeCommand(name: string, fields: Record<string, unknown>, verify: () => void) {
  verify();
  const key = pendingKey(name, fields);
  const operationId = pending.get(key) ?? crypto.randomUUID();
  pending.set(key, operationId);
  let result;
  try {
    result = await liveClient().rpc(name, {p: {operationId, ...fields}});
  } catch {
    verify();
    throw new LifeUnconfirmedCommand();
  }
  verify();
  const definitiveFailure = result.error && result.status !== 408 && (
    (result.status >= 400 && result.status < 500) ||
    (!result.status && /^(?:22|23|28|40|42|PGRST)/.test(result.error.code ?? '')));
  const receipt = result.data;
  const confirmed = !result.error && receipt?.status === 'applied' && (
    name === 'life_triage_command' ? Number.isSafeInteger(receipt.actionNo) :
      name === 'life_save_calendar' ? typeof receipt.id === 'string' && Number.isSafeInteger(receipt.version) :
        typeof receipt.operationId === 'string');
  if (!definitiveFailure && !confirmed && receipt?.status !== 'conflict') throw new LifeUnconfirmedCommand();
  pending.delete(key);
  return result;
}
