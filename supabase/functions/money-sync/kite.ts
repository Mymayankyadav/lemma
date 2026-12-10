import { readBoundedText } from '../_shared/money/edge-input.ts'
import { sha256 } from '../_shared/money/evidence.ts'
import { validIsin } from '../_shared/money/investment-evidence.ts'
import { kiteHandoffTag } from '../_shared/money/execution.ts'
import { cleanText, dayNumber, moneyRound } from '../_shared/money/stats.ts'

const kite = 'https://api.kite.trade'
const dataRecord = (value: unknown): Record<string,unknown> | null =>
  value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : null
const positive = (value: unknown): number => typeof value==='number' && Number.isFinite(value) && value>0 ? value : 0
const text = (value: unknown, max: number): string => typeof value==='string' ? cleanText(value,max) : ''

/** Kite trade timestamps are exchange fill times in IST. Exchange order timestamps are a separate field. */
export function normalizeKiteTrade(value:unknown,now:number,orderDetails?:unknown) {
  const row=dataRecord(value)
  if(!row) return null
  const reference=text(row.trade_id,60)
  const label=text(row.tradingsymbol,120)
  const units=positive(row.quantity??row.filled)
  const price=positive(row.average_price)
  const side=text(row.transaction_type,4)
  const timestamp=text(row.fill_timestamp,40)
  const exchange=text(row.exchange,10)
  const product=text(row.product,12)
  const valueOn=timestamp.slice(0,10)
  const today=new Date(now+330*60_000).toISOString().slice(0,10)
  if(!/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(timestamp)||
    !reference||!label||!Number.isSafeInteger(units)||units<=0||!price||!['BUY','SELL'].includes(side)||
    !Number.isFinite(dayNumber(valueOn))||valueOn>today||dayNumber(today)-dayNumber(valueOn)>2) return null
  const instant=Date.parse(timestamp.replace(' ','T')+'+05:30')
  if(!Number.isFinite(instant)||instant>now+120_000) return null
  const order=dataRecord(orderDetails)
  const orderReference=text(row.order_id,60)
  const tag=text(order?.tag,20)
  const bound=orderReference && orderReference===text(order?.order_id,60) && product==='CNC' && order?.product==='CNC' &&
    order.tradingsymbol===label && order.exchange===exchange && order.transaction_type===side && kiteHandoffTag.test(tag)
  return {
    kind:'trade',valueOn,occurredAt:new Date(instant).toISOString(),
    amountMinor:moneyRound(units*price*100)*(side==='BUY'?-1:1),
    reference,label,units,priceMinor:moneyRound(price*100),side,exchange,product,
    ...(bound ? {basketTag:tag,orderReference}:{}),
    basis:[exchange,reference,valueOn],
  }
}

async function successBody(response: Response): Promise<unknown> {
  if (!response.ok || Number(response.headers.get('content-length'))>4*1024*1024) throw new Error('Kite source unavailable')
  const content = await readBoundedText(response.body,4*1024*1024)
  const decoded = dataRecord(JSON.parse(content))
  if (decoded?.status!=='success') throw new Error('Kite source unavailable')
  return decoded.data
}

export async function authoritativeBrokerRows(credentials: { key:string;secret:string;brokerUser:string }, requestToken: string) {
  const checksum = await sha256(credentials.key + requestToken + credentials.secret)
  const auth = dataRecord(await successBody(await fetch(kite+'/session/token',{
    method:'POST',body:new URLSearchParams({api_key:credentials.key,request_token:requestToken,checksum}),
    headers:{'X-Kite-Version':'3'},redirect:'error',signal:AbortSignal.timeout(10000),
  })))
  if (typeof auth?.user_id !== 'string' || auth.user_id.toUpperCase() !== credentials.brokerUser.toUpperCase()) {
    throw new Error('Kite account was not the attested account')
  }
  const access = auth.access_token
  if (typeof access!=='string' || !/^[A-Za-z0-9_-]{5,200}$/.test(access)) throw new Error('Kite session unavailable')
  const read = async (path: '/portfolio/holdings' | '/portfolio/positions' | '/mf/holdings' | '/trades' | '/orders') =>
    successBody(await fetch(kite+path,{headers:{'X-Kite-Version':'3',Authorization:`token ${credentials.key}:${access}`},
      redirect:'error',signal:AbortSignal.timeout(12000)}))
  const [equity,positions,funds,trades,orders] = await Promise.all([
    read('/portfolio/holdings'),read('/portfolio/positions'),read('/mf/holdings'),read('/trades'),read('/orders'),
  ])
  const net = dataRecord(positions)?.net
  if (!Array.isArray(equity) || !Array.isArray(net) || !Array.isArray(funds) || !Array.isArray(trades) || !Array.isArray(orders) || orders.length>1500 ||
    equity.length + net.length + funds.length + trades.length>750) throw new Error('Kite evidence schema changed')

  const now = Date.now()
  const today = new Date(now+330*60_000).toISOString().slice(0,10)
  const holdings = [...equity.map(item=>({item,kind:'equity'})),...net.map(item=>({item,kind:'position'})),...funds.map(item=>({item,kind:'fund'}))]
  const normalized = holdings.flatMap(({item,kind})=>{
    const row=dataRecord(item)
    if (!row) return []
    const units=positive(row.quantity)+(kind==='equity'?positive(row.t1_quantity):0)
    const label=text(row.fund??row.tradingsymbol,120)
    const price=positive(row.last_price)
    const isin=text(row.isin??(kind==='fund'?row.tradingsymbol:''),12).toUpperCase()
    const statedOn=text(row.last_price_date,10)
    if (units<=0 || !label || !price || statedOn>today && Number.isFinite(dayNumber(statedOn))) return []
    const reference=validIsin(isin)?isin:text(row.tradingsymbol,35)
    return [{
      kind:'api_holding',valueOn:Number.isFinite(dayNumber(statedOn)) ? statedOn:today,
      amountMinor:moneyRound(units*price*100),reference,label,units,priceMinor:moneyRound(price*100),instrumentKind:kind,
      basis:[today,reference,kind,text(row.folio,60),units,price],
    }]
  })
  const ordersByReference = new Map<string,unknown>()
  for (const item of orders) {
    const id = text(dataRecord(item)?.order_id,60)
    if (id) ordersByReference.set(id,ordersByReference.has(id) ? null : item)
  }
  const observedTrades=trades.map(item=>normalizeKiteTrade(item,now,ordersByReference.get(text(dataRecord(item)?.order_id,60))))
    .filter(row=>row!==null)
  return Promise.all([...normalized,...observedTrades].map(async({basis,...row})=>({ ...row,rowHash:await sha256(JSON.stringify(basis)) })))
}
