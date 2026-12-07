import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {handleLifeSync, type Job, type SyncDependencies} from './handler.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
const auth = {persistSession: false, autoRefreshToken: false};
const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {auth});
async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const {data, error} = await db.rpc(name, args);
  if (error) throw new Error('Life sync database request failed.');
  return data as T;
}

const deps: SyncDependencies = {
  fetch,
  cronSecret: Deno.env.get('LIFE_SYNC_CRON_SECRET') ?? '',
  callbackUrl: url + '/functions/v1/life-sync',
  appUrl: Deno.env.get('LIFE_SYNC_APP_URL') ?? '',
  now: () => new Date(),
  sleep: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  owner: async authorization => {
    const client = createClient(url, anon, {auth, global: {headers: {Authorization: authorization}}});
    const {data, error} = await client.rpc('life_sync_owner');
    return error || typeof data !== 'string' ? null : data;
  },
  key: name => rpc('life_sync_provider_key', {p_name: 'life_sync_' + name}),
  control: (owner, provider, action, payload = {}) => rpc('life_sync_control', {
    p_owner: owner, p_provider: provider, p_action: action, p_payload: payload,
  }),
  stageOAuth: (hash, code) => rpc('life_sync_oauth_stage', {p_state_hash: hash, p_code: code}),
  takeOAuth: (owner, proofHash) => rpc('life_sync_oauth_take', {p_owner: owner, p_proof_hash: proofHash}),
  claim: () => rpc<Job[]>('life_sync_claim'),
  active: job => rpc('life_sync_job_active', {p_owner: job.owner, p_provider: job.provider, p_job: job.job}),
  finish: (job, result) => rpc('life_sync_finish', {
    p_owner: job.owner, p_provider: job.provider, p_job: job.job, p_result: result,
  }),
  reserveYouTube: () => rpc('life_sync_reserve_youtube'),
};
Deno.serve(request => handleLifeSync(request, deps));
