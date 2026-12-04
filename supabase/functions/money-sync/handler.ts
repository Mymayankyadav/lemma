import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { readBoundedBytes } from '../_shared/money/edge-input.ts'
import { validateIimaPacket, validateReferencePacket, verifyReferenceSignature } from './references.ts'
import { authoritativeBrokerRows } from './kite.ts'
import { authorisedMoneyWorker } from '../money-engine/handler.ts'
import { parseStatementCsv, sha256 } from '../_shared/money/evidence.ts'
import type { StatementHints } from '../_shared/money/evidence.ts'
import { amfiNavUrl, parseAmfiNav } from '../_shared/money/investment-evidence.ts'
import { amfiHistoryBytes, amfiHistoryUrl, amfiHistoryWindow, parseAmfiHistory } from './amfi-history.ts'
import { evaluateExperiment, type ExperimentPeriod } from './experiments.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const kitePublicLogin = 'https://kite.zerodha.com/connect/login'
const headers = {
  'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Methods':'POST,GET,OPTIONS', 'Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type',
}
const respond = (body: unknown, status = 200) => Response.json(body,{ status,headers })
const callback = (didSave: boolean) => new Response(
  '<!doctype html><html lang="en"><meta charset="utf-8"><title>Kite sync</title><meta name="referrer" content="no-referrer">' +
  (didSave ? '<h1>Kite evidence saved</h1><p>Return to Lemma to review your investments.</p>' :
    '<h1>Kite sync did not finish</h1><p>Return to Lemma to start another sync.</p>') + '</html>',
  { status:didSave ? 200 : 409,headers:{ ...headers,'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'" } },
)

const asObject = (value: unknown): Record<string,unknown> | null =>
  value!==null && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : null

async function jsonBody(request: Request, limit: number) {
  return asObject(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedBytes(request.body,limit))))
}

function client() {
  const url = Deno.env.get('SUPABASE_URL')
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  return url && service ? createClient(url,service,{ auth:{ persistSession:false, autoRefreshToken:false, detectSessionInUrl:false } }) : null
}
type Admin = NonNullable<ReturnType<typeof client>>

async function appOwner(request: Request, admin: Admin) {
  const match = /^Bearer ([A-Za-z0-9_.-]{40,12000})$/i.exec(request.headers.get('authorization') ?? '')
  if (!match) return null
  const claims = await admin.auth.getClaims(match[1])
  if (claims.error || !claims.data || claims.data.claims.client_id !== undefined || claims.data.claims.role!=='authenticated') return null
  const identity = await admin.auth.getUser(match[1])
  return identity.error || !identity.data.user || identity.data.user.id!==claims.data.claims.sub ? null : identity.data.user.id
}

const getKiteCredentials = () => {
  const key = Deno.env.get('KITE_API_KEY')
  const secret = Deno.env.get('KITE_API_SECRET')
  const owner = Deno.env.get('KITE_LEMMA_OWNER_ID')
  const brokerUser = Deno.env.get('KITE_EXPECTED_USER_ID')
  // A shared provider key must not turn any owner's redirect state into access to a different broker account.
  return key && secret && owner && brokerUser && uuid.test(owner) && /^[A-Za-z0-9]{4,20}$/.test(brokerUser) &&
    /^[A-Za-z0-9]{6,64}$/.test(key) ? { key,secret,owner,brokerUser } : null
}

async function syncAmfi(request: Request, admin: Admin) {
  if (request.method!=='POST') return respond({error:'method'},405)
  if (!await authorisedMoneyWorker(request)) return respond({error:'unauthorized'},401)
  const response = await fetch(amfiNavUrl,{signal:AbortSignal.timeout(15000),redirect:'error'})
  if (!response.ok) return respond({error:'source_unavailable'},503)
  const data = new TextDecoder('utf-8').decode(await readBoundedBytes(response.body,16*1024*1024))
  const previous = Number(Deno.env.get('MONEY_NAV_LAST_SCHEME_COUNT'))
  const parsed = parseAmfiNav(data,Number.isFinite(previous) && previous>0 ? previous : undefined)
  if (!parsed.ok) return respond({error:parsed.reason},422)
  const saved = await admin.rpc('money_sync_store_nav',{p_rows:parsed.rows.map(row=>({
    isin:row.isin,price_day:row.on,nav:row.nav,accumulating:row.accumulating,
  }))})
  return saved.error ? respond({error:'quote_store_unavailable'},503) : respond({status:'ok',schemes:parsed.count,quotesSaved:saved.data})
}

async function syncAmfiHistory(request: Request, admin: Admin) {
  if (request.method!=='POST') return respond({error:'method'},405)
  if (!await authorisedMoneyWorker(request)) return respond({error:'unauthorized'},401)
  const today = new Date(Date.now()+330*60_000).toISOString().slice(0,10)
  const window = amfiHistoryWindow(await jsonBody(request,16*1024),today)
  if (!window) return respond({error:'invalid_history_window'},400)
  const source = await fetch(amfiHistoryUrl(window),{signal:AbortSignal.timeout(50_000),redirect:'error'})
  if (!source.ok) return respond({error:'source_unavailable'},503)
  const history = parseAmfiHistory(new TextDecoder('utf-8').decode(await readBoundedBytes(source.body,amfiHistoryBytes)),window)
  if (!history.ok) return respond({error:history.reason},422)
  const saved = await admin.rpc('money_sync_store_nav_history',{p_rows:history.rows,p_from:window.from,p_until:window.through})
  return saved.error ? respond({error:'quote_store_unavailable'},503)
    : respond({status:'ok',from:window.from,through:window.through,quotesReceived:history.rows.length,quotesSaved:saved.data,missing:history.missing})
}

async function syncReferences(request:Request,admin:Admin) {
  if(request.method!=='POST') return respond({error:'method'},405)
  if(!await authorisedMoneyWorker(request)) return respond({error:'unauthorized'},401)
  const secret=Deno.env.get('MONEY_REFERENCE_SIGNING_SECRET')
  if(!secret) return respond({error:'reference_signing_unconfigured'},503)
  const bytes=await readBoundedBytes(request.body,5*1024*1024)
  const signature=request.headers.get('x-money-reference-signature')??''
  if(!await verifyReferenceSignature(bytes,signature,secret)) return respond({error:'reference_signature_invalid'},401)
  const metadata=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  if(asObject(metadata)?.provider==='iima') {
    const factor=validateIimaPacket(metadata)
    if(!factor) return respond({error:'reference_schema_invalid'},422)
    const stored=await admin.rpc('money_iima_factor_ingest',{p_source_url:factor.sourceUrl,p_release:factor.release,p_rows:factor.rows})
    return stored.error ? respond({error:'reference_store_unavailable'},503)
      : respond({status:'ok',receipt:{factors:stored.data,release:factor.release}})
  }
  const amcHosts=(Deno.env.get('MONEY_REFERENCE_AMC_HOSTS')??'').split(',')
    .map(host=>host.trim().toLowerCase()).filter(host=>/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(host))
  const packet=validateReferencePacket(metadata,amcHosts)
  if(!packet) return respond({error:'reference_schema_invalid'},422)
  const stored=await admin.rpc('money_reference_ingest',{p:packet})
  return stored.error ? respond({error:'reference_store_unavailable'},503) : respond({status:'ok',receipt:stored.data})
}

async function concludeExperiment(request: Request,admin: Admin,owner: string) {
  const data=await jsonBody(request,1024)
  if(!data||typeof data.id!=='string'||!uuid.test(data.id)) return respond({error:'experiment_required'},400)
  const inputs=await admin.rpc('money_experiment_inputs_service',{p_owner:owner,p_id:data.id})
  if(inputs.error) return respond({error:'experiment_unavailable'},503)
  if(!inputs.data) return respond({error:'experiment_not_found'},404)
  const period=inputs.data as ExperimentPeriod
  if(period.id!==data.id||!Number.isSafeInteger(period.version)||!/^wm:[a-f0-9]{64}$/.test(period.watermark)) {
    return respond({error:'experiment_unavailable'},503)
  }
  const result=evaluateExperiment(period)
  if(!result) return respond({error:'experiment_needs_complete_weeks'},409)
  const saved=await admin.rpc('money_experiment_store',{
    p_owner:owner,p_id:period.id,p_version:period.version,p_watermark:period.watermark,p_result:result,
  })
  return saved.error ? respond({error:'experiment_changed'},409) : respond(saved.data)
}

async function startKite(request: Request, admin: Admin, owner: string) {
  const credentials = getKiteCredentials()
  if (!credentials || credentials.owner!==owner) return respond({error:'kite_not_configured'},503)
  const metadata = await jsonBody(request,4096)
  if (!metadata || typeof metadata.accountId!=='string' || !uuid.test(metadata.accountId)) return respond({error:'select_investment_account'},400)
  const state = crypto.randomUUID().replace(/-/g,'') + crypto.randomUUID().replace(/-/g,'')
  const begin = await admin.rpc('money_sync_begin_kite',{ p_owner:owner,p_account:metadata.accountId,p_state_hash:await sha256(state) })
  if (begin.error) return respond({error:'select_investment_account'},400)
  const url = new URL(kitePublicLogin)
  url.search = new URLSearchParams({v:'3',api_key:credentials.key,redirect_params:new URLSearchParams({state}).toString()}).toString()
  return respond({url:url.toString(),jobId:begin.data,expiresInSeconds:600})
}

async function kiteCallback(request: Request, admin: Admin) {
  const credentials = getKiteCredentials()
  if (!credentials) return callback(false)
  const params = new URL(request.url).searchParams
  const returned = params.get('redirect_params')
  const state = params.get('state') ?? (returned?.length && returned.length<1000 ? new URLSearchParams(returned).get('state') : null)
  const token = params.get('request_token')
  if (!state || !/^[a-z0-9]{64}$/.test(state) || !token || !/^[A-Za-z0-9_-]{5,200}$/.test(token)) return callback(false)
  const lease = crypto.randomUUID()
  const claim = await admin.rpc('money_sync_claim_kite',{ p_state_hash:await sha256(state),p_lease_id:lease })
  if (claim.error || !claim.data) return callback(false)
  try {
    const rows = await authoritativeBrokerRows(credentials,token)
    const saved = await admin.rpc('money_sync_finish_kite',{ p_job:claim.data,p_lease_id:lease,p_rows:rows })
    if (saved.error || saved.data===null) throw new Error('Account evidence did not persist')
    return callback(true)
  } catch {
    await admin.rpc('money_sync_finish_kite',{ p_job:claim.data,p_lease_id:lease,p_rows:null })
    return callback(false)
  }
}

export async function handleMoneySync(request: Request): Promise<Response> {
  if (request.method==='OPTIONS') return new Response(null,{status:204,headers})
  const path = new URL(request.url).pathname.replace(/\/+$/,'')
  const admin = client()
  if (!admin) return respond({error:'configuration'},503)
  try {
    if (path.endsWith('/references')) return await syncReferences(request,admin)
    if (path.endsWith('/prices/amfi/history')) return await syncAmfiHistory(request,admin)
    if (path.endsWith('/prices/amfi')) return await syncAmfi(request,admin)
    if (path.endsWith('/kite/callback')) return request.method==='GET' ? await kiteCallback(request,admin) : respond({error:'method'},405)
    if (request.method!=='POST') return respond({error:'method'},405)
    const owner = await appOwner(request,admin)
    if (!owner) return respond({error:'app_session_required'},401)
    if (path.endsWith('/experiments/evaluate')) return await concludeExperiment(request,admin,owner)
    if (path.endsWith('/kite/config')) {
      const credentials=getKiteCredentials()
      if(!credentials||credentials.owner!==owner||Deno.env.get('MONEY_KITE_BASKET_ENABLED')!=='true') {
        return respond({error:'kite_basket_unavailable'},404)
      }
      return respond({apiKey:credentials.key})
    }
    if (path.endsWith('/kite/start')) return await startKite(request,admin,owner)
    if (path.endsWith('/csv')) {
      const data = await jsonBody(request,4*1024*1024)
      if (!data || typeof data.text!=='string') return respond({error:'csv_required'},400)
      const candidate = asObject(data.hints)
      const hints: StatementHints = {
        accountMask:typeof candidate?.accountMask==='string' ? candidate.accountMask : undefined,
        periodFrom:typeof candidate?.periodFrom==='string' ? candidate.periodFrom : undefined,
        periodTo:typeof candidate?.periodTo==='string' ? candidate.periodTo : undefined,
        openingMinor:typeof candidate?.openingMinor==='number' ? candidate.openingMinor : undefined,
        closingMinor:typeof candidate?.closingMinor==='number' ? candidate.closingMinor : undefined,
      }
      return respond({ ...parseStatementCsv(data.text,hints),fileHash:await sha256(data.text),grade:'reported' })
    }
    return respond({error:'unknown_route'},404)
  } catch (error) {
    return respond({error:error instanceof RangeError ? 'body_limit' : error instanceof SyntaxError ? 'invalid_body' : 'source_unavailable'},
      error instanceof RangeError ? 413 : error instanceof SyntaxError ? 400 : 503)
  }
}
