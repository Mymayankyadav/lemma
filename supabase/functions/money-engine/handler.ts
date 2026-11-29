import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { readBoundedText } from '../_shared/money/edge-input.ts'
import { moneyInsights } from './insights.ts'
import type { InsightInput } from './insights.ts'
import { sha256 } from '../_shared/money/evidence.ts'
import { runForecastSlice } from './worker.ts'
import type { ForecastCursor, ForecastPayload } from './worker.ts'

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

export async function handleMoneyWorker(request: Request): Promise<Response> {
  if (request.method !== 'POST') return answer({ error: 'method' }, 405)
  if (!await authorisedMoneyWorker(request)) return answer({ error: 'unauthorised' }, 401)
  const url = Deno.env.get('SUPABASE_URL')
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !service) return answer({ error: 'configuration' }, 503)
  const params = new URL(request.url).searchParams
  const requested = params.get('job')
  if (requested !== null && !uuid.test(requested)) return answer({ error: 'invalid_job' }, 400)
  const admin = createClient(url,service,{ auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false } })
  const action = params.get('action')
  const sourceSha256 = Deno.env.get('MONEY_ENGINE_SOURCE_SHA256')
  if (action === 'attest-harness') {
    if (!sourceSha256 || !/^[a-f0-9]{64}$/.test(sourceSha256)) return answer({error:'configuration'},503)
    try {
      const raw=await readBoundedText(request.body,64000)
      const parsed=JSON.parse(raw)
      const qualified=await admin.rpc('money_engine_attest_harness',{p:{
        ...parsed,sourceSha256,policyVersion:'money-prob-1',targetAlpha:parsed.targetAlpha??.05,artifactSha256:await sha256(raw),
      }})
      return qualified.error ? answer({error:'invalid_attestation'},400) : answer({status:'recorded',passed:qualified.data})
    } catch { return answer({error:'invalid_attestation'},400) }
  }
  if (action === 'attest-components') {
    try {
      const raw=await readBoundedText(request.body,10000)
      const {owner,...parsed}=JSON.parse(raw)
      if (!uuid.test(owner??'')) return answer({error:'invalid_owner'},400)
      const stored=await admin.rpc('money_engine_attest_components',{p_user:owner,p:{...parsed,policyVersion:'money-prob-1'}})
      return stored.error ? answer({error:'invalid_attestation'},400) : answer({status:'recorded',recorded:stored.data})
    } catch { return answer({error:'invalid_attestation'},400) }
  }
  if (action === 'insights') {
    const lease=crypto.randomUUID()
    const claimed=await admin.rpc('money_insights_claim',{p_lease_id:lease})
    if(claimed.error) return answer({error:'insights_queue_unavailable'},503)
    if(!claimed.data) return answer({status:'idle'})
    if(claimed.data.status==='superseded') return answer({status:'superseded'})
    const input=claimed.data as InsightInput
    try {
      const saved=await admin.rpc('money_insights_save',{
        p_job_id:input.id,p_lease_id:lease,p_watermark:input.watermark,p_suggestions:moneyInsights(input),
      })
      return saved.error ? answer({error:'insights_checkpoint_unavailable'},503) : answer(saved.data)
    } catch {
      return answer({error:'insights_input_invalid'},422)
    }
  }
  if (action === 'close' || params.get('enqueue') === 'daily') {
    const closed=await admin.rpc('money_engine_close_origins',{p_limit:20})
    if (closed.error) return answer({error:'calibration_unavailable'},503)
    if (action === 'close') return answer({status:'ok',closed:closed.data})
  }
  if (params.get('enqueue') === 'daily') {
    const queued = await admin.rpc('money_engine_enqueue_due',{ p_limit:25 })
    if (queued.error) return answer({ error: 'queue_unavailable' }, 503)
  }
  const lease = crypto.randomUUID()
  const claimed = await admin.rpc('money_engine_claim',{ p_job_id:requested,p_lease_id:lease })
  if (claimed.error) return answer({ error: 'queue_unavailable' }, 503)
  if (!claimed.data) return answer({ status: 'idle' })
  if (claimed.data.status === 'superseded') return answer(claimed.data)
  const job = claimed.data as { id: string; payload: ForecastPayload; cursor: ForecastCursor | null }
  const start = performance.now()
  try {
    const context = await admin.rpc('money_engine_live_context',{p_user:job.payload.owner,p_target_alpha:job.payload.targetAlpha??.05})
    if (context.error) return answer({error:'calibration_unavailable'},503)
    const qualification={ ...context.data,...(sourceSha256 && /^[a-f0-9]{64}$/.test(sourceSha256) ? {sourceSha256} : {}) }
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
