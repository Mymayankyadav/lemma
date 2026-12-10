import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0'
import { readBoundedText } from '../_shared/money/edge-input.ts'
import { learnMoneyPreferences } from './preferences.ts'
import { moneyInsights } from './insights.ts'
import type { InsightInput } from './insights.ts'
import { sha256 } from '../_shared/money/evidence.ts'
import { moneyEngineCodeSha256 } from './source.ts'
import { estimateLevelStock } from './stock.ts'
import type { LevelStockInput } from './stock.ts'
import { runForecastSlice } from './worker.ts'
import type { ForecastCursor, ForecastPayload, ForecastQualification } from './worker.ts'

const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' }
const answer = (data: unknown, status = 200) => Response.json(data, { status, headers })
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function authorisedMoneyWorker(request: Request) {
  const secret = Deno.env.get('MONEY_ENGINE_WORKER_SECRET')
  const provided = request.headers.get('x-money-worker') ?? ''
  if (!secret || provided.length !== secret.length) return false
  const encoder = new TextEncoder()
  const [expected, actual] = await Promise.all([secret, provided].map(value =>
    crypto.subtle.digest('SHA-256', encoder.encode(value)).then(value => new Uint8Array(value))))
  let difference = 0
  for (let index = 0; index < expected.length; index++) difference |= expected[index] ^ actual[index]
  return difference === 0
}

export async function handleMoneyWorker(request: Request, adminClient?: Pick<SupabaseClient, 'rpc'>): Promise<Response> {
  if (request.method !== 'POST') return answer({ error: 'method' }, 405)
  if (!await authorisedMoneyWorker(request)) return answer({ error: 'unauthorised' }, 401)
  const url = Deno.env.get('SUPABASE_URL')
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !service) return answer({ error: 'configuration' }, 503)
  const params = new URL(request.url).searchParams
  const requested = params.get('job')
  if (requested !== null && !uuid.test(requested)) return answer({ error: 'invalid_job' }, 400)
  const admin = adminClient ?? (await import('npm:@supabase/supabase-js@2.118.0')).createClient(
    url,service,{ auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false } })
  const action = params.get('action')
  const configuredSource = Deno.env.get('MONEY_ENGINE_SOURCE_SHA256')
  const sourceSha256 = configuredSource===moneyEngineCodeSha256 ? moneyEngineCodeSha256 : undefined
  if (action === 'attest-harness') {
    if (!sourceSha256 || !/^[a-f0-9]{64}$/.test(sourceSha256)) return answer({error:'configuration'},503)
    try {
      const raw=await readBoundedText(request.body,64000)
      const parsed=JSON.parse(raw)
      if(parsed.sourceSha256!==sourceSha256||parsed.policyVersion!=='money-prob-1') return answer({error:'source_version_mismatch'},409)
      const qualified=await admin.rpc('money_engine_attest_harness',{p:{
        ...parsed,sourceSha256,policyVersion:'money-prob-1',targetAlpha:parsed.targetAlpha??.05,artifactSha256:await sha256(raw),
      }})
      return qualified.error ? answer({error:'invalid_attestation'},400) : answer({status:'recorded',passed:qualified.data})
    } catch { return answer({error:'invalid_attestation'},400) }
  }
  if (action === 'attest-components') {
    if (!sourceSha256) return answer({error:'configuration'},503)
    try {
      const raw=await readBoundedText(request.body,10000)
      const {owner,...parsed}=JSON.parse(raw)
      if (!uuid.test(owner??'')) return answer({error:'invalid_owner'},400)
      if(parsed.sourceFingerprint!==sourceSha256||parsed.policyVersion!=='money-prob-1') return answer({error:'source_version_mismatch'},409)
      const stored=await admin.rpc('money_engine_attest_components',{p_user:owner,p:parsed})
      return stored.error ? answer({error:'invalid_attestation'},400) : answer({status:'recorded',recorded:stored.data})
    } catch { return answer({error:'invalid_attestation'},400) }
  }
  if (action === 'preferences') {
    const claimed=await admin.rpc('money_preferences_claim')
    if(claimed.error) return answer({error:'preference_queue_unavailable'},503)
    if(!claimed.data) return answer({status:'idle'})
    try {
      const input=claimed.data
      const computed=learnMoneyPreferences(input.samples,input.statedOrder)
      const saved=await admin.rpc('money_preferences_save',{
        p_user:input.owner,p_kind:input.kind,p_fingerprint:input.fingerprint,p_state:computed,
      })
      return saved.error ? answer({error:'preference_checkpoint_unavailable'},503) : answer({status:saved.data?'done':'superseded'})
    } catch { return answer({error:'preference_input_invalid'},422) }
  }
  if (action === 'handoffs') {
    const reconciled=await admin.rpc('money_execution_reconcile_due',{p_limit:20})
    return reconciled.error ? answer({error:'handoff_reconciliation_unavailable'},503)
      : answer({status:'ok',reconciled:reconciled.data})
  }
  if (action === 'insights') {
    const lease=crypto.randomUUID()
    const claimed=await admin.rpc('money_insights_claim',{p_lease_id:lease})
    if(claimed.error) return answer({error:'insights_queue_unavailable'},503)
    if(!claimed.data) return answer({status:'idle'})
    if(claimed.data.status==='superseded') return answer({status:'superseded'})
    const input=claimed.data as InsightInput
    try {
      const learning=await admin.rpc('money_match_learning_inputs',{p_job_id:input.id,p_lease_id:lease,p_watermark:input.watermark})
      if(learning.error) return answer({error:'matching_inputs_unavailable'},503)
      const suggestions=moneyInsights({...input,matchLearning:learning.data??undefined}).map(suggestion=>suggestion.meta?.automaticProposed===true&&sourceSha256
        ? {...suggestion,meta:{...suggestion.meta,sourceSha256}}
        : suggestion)
      const stockInputs=await admin.rpc('money_supply_level_inputs',{p_job_id:input.id,p_lease_id:lease})
      if(stockInputs.error) return answer({error:'stock_inputs_unavailable'},503)
      const stocks=stockInputs.data as LevelStockInput[]
      if(stocks.length) {
        const estimates=stocks.map(estimateLevelStock).filter(estimate=>estimate!==null)
        if(estimates.length) {
          const stored=await admin.rpc('money_supply_level_store',{
            p_job_id:input.id,p_lease_id:lease,p_on:stocks[0].on,p_results:estimates,
          })
          if(stored.error) return answer({error:'stock_checkpoint_unavailable'},503)
        }
      }
      const saved=await admin.rpc('money_insights_save',{
        p_job_id:input.id,p_lease_id:lease,p_watermark:input.watermark,p_suggestions:suggestions,
      })
      return saved.error ? answer({error:'insights_checkpoint_unavailable'},503) : answer(saved.data)
    } catch {
      return answer({error:'insights_input_invalid'},422)
    }
  }
  let moreOrigins = false
  if (action === 'close' || params.get('enqueue') === 'daily') {
    const closed=await admin.rpc('money_engine_close_origins',{p_limit:20})
    if (closed.error) return answer({error:'calibration_unavailable'},503)
    moreOrigins = closed.data === 20
    if (action === 'close') {
      if (moreOrigins) {
        const next = await admin.rpc('money_worker_kick',{p_action:'close'})
        if (next.error || next.data !== true) return answer({error:'calibration_continuation_unavailable'},503)
      }
      return answer({status:'ok',closed:closed.data})
    }
  }
  if (params.get('enqueue') === 'daily') {
    const queued = await admin.rpc('money_engine_enqueue_due',{ p_limit:25 })
    if (queued.error) return answer({ error: 'queue_unavailable' }, 503)
    const supplies = await admin.rpc('money_supply_level_enqueue_due',{p_limit:25})
    if (supplies.error) return answer({error:'stock_queue_unavailable'},503)
    // Saturated batches continue through the same durable dispatch as the daily cron.
    if (queued.data === 25 || supplies.data === 25 || moreOrigins) {
      const next = await admin.rpc('money_worker_kick',{p_action:'enqueue'})
      if (next.error || next.data !== true) return answer({error:'daily_continuation_unavailable'},503)
    }
  }
  const lease = crypto.randomUUID()
  const claimed = await admin.rpc('money_engine_claim',{ p_job_id:requested,p_lease_id:lease })
  if (claimed.error) return answer({ error: 'queue_unavailable' }, 503)
  if (!claimed.data) return answer({ status: 'idle' })
  if (claimed.data.status === 'superseded') return answer(claimed.data)
  const job = claimed.data as { id: string; payload: ForecastPayload; cursor: ForecastCursor | null }
  const start = performance.now()
  try {
    let qualification: ForecastQualification = {}
    if (sourceSha256) {
      const context = await admin.rpc('money_engine_source_context',{
        p_user:job.payload.owner,p_target_alpha:job.payload.targetAlpha??.05,p_source:sourceSha256,
      })
      if (context.error) return answer({error:'calibration_unavailable'},503)
      qualification = { ...context.data,sourceSha256 }
    }
    const result = runForecastSlice(job.payload, job.cursor,450,qualification)
    const saved = await admin.rpc('money_engine_checkpoint',{
      p_job_id:job.id,p_lease_id:lease,p_cursor:result.cursor,p_result:result.runs,
      p_elapsed_ms:Math.ceil(performance.now()-start),
    })
    if (saved.error) return answer({ error: 'checkpoint_unavailable', id:job.id }, 503)
    return answer(saved.data)
  } catch (error) {
    const saved = await admin.rpc('money_engine_checkpoint',{
      p_job_id:job.id,p_lease_id:lease,p_cursor:null,p_error:error instanceof RangeError ? 'invalid_input' : 'compute_error',
    })
    if (saved.error) return answer({ error: 'checkpoint_unavailable', id:job.id }, 503)
    return answer(saved.data)
  }
}
