import type {Config, Provider} from '../../../supabase/functions/life-sync/providers';
import {liveClient} from '../live/client';

export const integrations = {
  gmail: {label: 'Gmail', detail: 'Read-only sender, subject and redacted snippets.'},
  youtube: {label: 'YouTube', detail: 'Cache public videos for a search query.'},
  arxiv: {label: 'arXiv', detail: 'Follow recent papers for your saved queries.'},
  github: {label: 'GitHub', detail: 'Follow public activity for a GitHub username.'},
} satisfies Record<Provider, {label: string; detail: string}>;
export type IntegrationState = {
  provider: Provider;
  status: 'disconnected' | 'ready' | 'needs_auth' | 'quota' | 'error';
  config: Config;
  syncedAt: string | null;
};
const demoKey = 'lemma.example.life-integrations';
const initial: IntegrationState[] = [{provider: 'gmail', status: 'needs_auth', config: {}, syncedAt: null}];
export const integrationQueryKey = (demo: boolean) => ['life-integrations', demo] as const;

export async function readIntegrations(demo: boolean): Promise<IntegrationState[]> {
  if (demo) {
    try { return JSON.parse(localStorage.getItem(demoKey) ?? 'null') ?? initial; }
    catch { return initial; }
  }
  const {data, error} = await liveClient().rpc('life_sync_status');
  if (error) throw new Error('Life integrations could not be loaded.');
  return data ?? [];
}

export async function changeIntegration(demo: boolean, provider: Provider, action: 'connect' | 'disconnect', config: Config, native: boolean) {
  if (demo) {
    const rows = (await readIntegrations(true)).filter(row => row.provider !== provider);
    localStorage.setItem(demoKey, JSON.stringify([...rows, {provider, config, syncedAt: null,
      status: action === 'connect' ? 'ready' : 'disconnected'}]));
    return {};
  }
  return invokeIntegration({action, provider, config, native});
}


const gmailProofKey = 'lemma.life.gmail-confirmation';
export function rememberGmailConfirmation(proof: string) {
  sessionStorage.setItem(gmailProofKey, proof);
}

export async function confirmGmailConnection() {
  const proof = sessionStorage.getItem(gmailProofKey);
  if (!proof) throw new Error('Return to the tab that started the Gmail connection.');
  try {
    await invokeIntegration({action: 'confirm', provider: 'gmail', proof});
  } finally {
    if (sessionStorage.getItem(gmailProofKey) === proof) sessionStorage.removeItem(gmailProofKey);
  }
}

async function invokeIntegration(body: Record<string, unknown>) {
  const {data, error} = await liveClient().functions.invoke<{authorize?: string; confirmation?: string}>('life-sync', {body});
  if (error) {
    const response = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
    throw new Error(typeof response?.error === 'string' ? response.error : 'The integration could not be updated. Try again.');
  }
  return data ?? {};
}
