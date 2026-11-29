import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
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
    const result = runForecastSlice(job.payload, job.cursor)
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
