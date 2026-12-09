import type {MoneyCommand, MoneyConnection, MoneyReceipt} from '../../data/money/contract';
import {makeMoneyCommand} from '../../data/money/value';
import type {MoneyRevocationOperation, RevocationWorkerContext, RevocationWorkerResult} from './revocationWorkerMessage';

type GrantAuthorization = Pick<MoneyConnection, 'version' | 'expiresAt' | 'scopes' | 'purposes'>;

export function moneyGrantSignature(grant: GrantAuthorization) {
  return JSON.stringify([grant.version, grant.expiresAt, [...grant.scopes].sort(), [...grant.purposes].sort()]);
}

export function activeMoneyGrant(grant: Pick<MoneyConnection, 'revokedAt' | 'expiresAt'>) {
  return grant.revokedAt === null && Date.parse(grant.expiresAt) > Date.now();
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(element => typeof element === 'string');
}

export function matchingMoneyGrantVersion(connections: unknown, {id, signature}: MoneyRevocationOperation) {
  if (!Array.isArray(connections)) return null;
  const current = connections.find(row => row?.id === id) as MoneyConnection | undefined;
  if (!current || !Number.isSafeInteger(current.version) || current.version < 1 || !activeMoneyGrant(current) ||
      !isTextList(current.scopes) || !isTextList(current.purposes)) return null;
  return moneyGrantSignature(current) === signature ? current.version : null;
}

export function moneyRevocationResult(value: unknown, command: MoneyCommand): RevocationWorkerResult {
  if (!value || typeof value !== 'object') return 'failed';
  const receipt = value as Partial<MoneyReceipt>;
  if (receipt.operationId !== command.operationId) return 'failed';
  if (receipt.status === 'conflict') return 'changed';
  if ((receipt.status !== 'applied' && receipt.status !== 'replayed') || !Array.isArray(receipt.changed)) return 'failed';
  return receipt.changed.some(row => row?.resource === 'money_grants' && row.id === command.target.id &&
    Number.isSafeInteger(row.version) && row.version > command.expectedVersion) ? 'revoked' : 'failed';
}

export async function revokeMoneyGrantInWorker(operation: MoneyRevocationOperation,
  {db, signal, sessionIsCurrent}: RevocationWorkerContext): Promise<RevocationWorkerResult> {
  const {data: snapshot, error: readError} = await db.rpc('money_snapshot').abortSignal(signal);
  if (readError || !snapshot || !Array.isArray(snapshot.connections)) return 'failed';
  if (!await sessionIsCurrent()) return 'changed';
  signal.throwIfAborted();
  const version = matchingMoneyGrantVersion(snapshot.connections, operation);
  if (version === null) return 'changed';
  const command = makeMoneyCommand('money_grants', 'revoke', {}, operation.id, version);
  const {data: receipt, error: writeError} = await db.rpc('money_command', {p: command}).abortSignal(signal);
  return writeError ? 'failed' : moneyRevocationResult(receipt, command);
}
