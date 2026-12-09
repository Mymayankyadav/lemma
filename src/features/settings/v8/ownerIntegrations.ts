import {useSyncExternalStore} from 'react';
import {useQuery} from '@tanstack/react-query';
import type {Config, Provider} from '../../../../supabase/functions/life-sync/providers';
import {authGeneration, onAccountChange} from '../../../data/authBoundary';
import {changeIntegration, integrationQueryKey, readIntegrations, type IntegrationState} from '../../../data/life/integrations';
import {assertSettingsOwner, captureSettingsOwner, isSettingsOwnerCurrent, settingsOwnerClient, type SettingsOwnerScope} from './settingsOwnerWrite';

type OwnerClient = Awaited<ReturnType<typeof settingsOwnerClient>>;
type IntegrationReceipt = {authorize?: string; confirmation?: string};

export function ownerIntegrationQueryKey(scope: SettingsOwnerScope) {
  return scope.mode === 'demo' ? [...integrationQueryKey(true), scope.profile] as const :
    [...integrationQueryKey(false), scope.generation, scope.owner] as const;
}

export function useIntegrationSession() {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const scope = captureSettingsOwner();
  return {generation, scope, isCurrent: () => isSettingsOwnerCurrent(scope)};
}

export function useOwnerIntegrations(enabled = true) {
  const {scope, isCurrent} = useIntegrationSession();
  return useQuery({queryKey: ownerIntegrationQueryKey(scope), enabled: enabled && (scope.mode === 'demo' || !!scope.owner),
    queryFn: async () => {
      if (!isCurrent()) throw new Error('Account changed');
      const rows = await readIntegrations(scope.mode === 'demo');
      if (!isCurrent()) throw new Error('Account changed');
      return rows;
    },
  });
}

export async function readOwnerIntegrationState(scope: SettingsOwnerScope): Promise<IntegrationState[]> {
  assertSettingsOwner(scope);
  if (scope.mode === 'demo') return readIntegrations(true);
  const {db, verify} = await settingsOwnerClient(scope);
  verify();
  const {data, error} = await db.rpc('life_sync_status');
  verify();
  if (error) throw new Error('Life integrations could not be loaded.');
  return data ?? [];
}

async function invokeIntegration({db, verify}: OwnerClient, body: Record<string, unknown>) {
  verify();
  const {data, error} = await db.functions.invoke<IntegrationReceipt>('life-sync', {body});
  verify();
  if (error) {
    const response = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
    verify();
    throw new Error(typeof response?.error === 'string' ? response.error : 'The integration could not be updated. Try again.');
  }
  return data ?? {};
}

export async function changeOwnerIntegration(scope: SettingsOwnerScope, provider: Provider,
  action: 'connect' | 'disconnect', config: Config, native: boolean) {
  assertSettingsOwner(scope);
  if (scope.mode === 'demo') {
    const receipt = await changeIntegration(true, provider, action, config, native);
    assertSettingsOwner(scope);
    return {receipt, binding: null};
  }
  const binding = await settingsOwnerClient(scope);
  const receipt = await invokeIntegration(binding, {action, provider, config, native});
  return {receipt, binding};
}

const ownerGmailProofKey = 'lemma.life.gmail-confirmation.owner.v1';

export function rememberOwnerGmailConfirmation(binding: OwnerClient, proof: string) {
  binding.verify();
  sessionStorage.setItem(ownerGmailProofKey, JSON.stringify({owner: binding.owner, sessionId: binding.sessionId, proof}));
}

export async function confirmOwnerGmailConnection(scope: SettingsOwnerScope, expectedProof?: string) {
  const binding = await settingsOwnerClient(scope);
  const stored = sessionStorage.getItem(ownerGmailProofKey);
  let pending: {owner?: unknown; sessionId?: unknown; proof?: unknown} | null = null;
  try {pending = stored ? JSON.parse(stored) : null;}
  catch { /* An incomplete handoff requires a fresh Gmail decision. */ }
  if (!pending || pending.owner !== binding.owner || pending.sessionId !== binding.sessionId ||
      typeof pending.proof !== 'string' || (expectedProof !== undefined && pending.proof !== expectedProof)) {
    throw new Error('Return to the signed-in session that started the Gmail connection.');
  }
  try {
    await invokeIntegration(binding, {action: 'confirm', provider: 'gmail', proof: pending.proof});
  } finally {
    if (sessionStorage.getItem(ownerGmailProofKey) === stored) sessionStorage.removeItem(ownerGmailProofKey);
  }
}
