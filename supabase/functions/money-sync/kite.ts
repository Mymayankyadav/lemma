import { readBoundedText } from '../_shared/money/edge-input.ts'
import { sha256 } from '../_shared/money/evidence.ts'
import { validIsin } from '../_shared/money/investment-evidence.ts'
import { cleanText, dayNumber, moneyRound } from '../_shared/money/stats.ts'

const kite = 'https://api.kite.trade'
const dataRecord = (value: unknown): Record<string,unknown> | null =>
  value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : null
const positive = (value: unknown): number => typeof value==='number' && Number.isFinite(value) && value>0 ? value : 0
const text = (value: unknown, max: number): string => typeof value==='string' ? cleanText(value,max) : ''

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
  const read = async (path: '/portfolio/holdings' | '/portfolio/positions' | '/mf/holdings' | '/trades') =>
    successBody(await fetch(kite+path,{headers:{'X-Kite-Version':'3',Authorization:`token ${credentials.key}:${access}`},
      redirect:'error',signal:AbortSignal.timeout(12000)}))
  const [equity,positions,funds,trades] = await Promise.all([read('/portfolio/holdings'),read('/portfolio/positions'),read('/mf/holdings'),read('/trades')])
  const net = dataRecord(positions)?.net
  if (!Array.isArray(equity) || !Array.isArray(net) || !Array.isArray(funds) || !Array.isArray(trades) ||
    equity.length + net.length + funds.length + trades.length>750) throw new Error('Kite evidence schema changed')

  const today = new Date(Date.now()+330*60_000).toISOString().slice(0,10)
  const holdings = [...equity.map(item=>({item,kind:'equity'})),...net.map(item=>({item,kind:'position'})),...funds.map(item=>({item,kind:'fund'}))]
  const normalized = holdings.flatMap(({item,kind})=>{
    const row=dataRecord(item)
    if (!row) return []
    const units=positive(row.quantity)+(kind==='equity'?positive(row.t1_quantity):0)
    const label=text(row.fund??row.tradingsymbol,120)
    const price=positive(row.last_price)
    const isin=text(row.isin??(kind==='fund'?row.tradingsymbol:''),12).toUpperCase()
    const statedOn=text(row.last_price_date,10)
    if (units<=0 || !label || !price) return []
    const reference=validIsin(isin)?isin:text(row.tradingsymbol,35)
    return [{
      kind:'api_holding',valueOn:Number.isFinite(dayNumber(statedOn)) && statedOn<=today ? statedOn:today,
      amountMinor:moneyRound(units*price*100),reference,label,units,priceMinor:moneyRound(price*100),instrumentKind:kind,
      basis:[today,reference,kind,text(row.folio,60),units,price],
    }]
  })
  const observedTrades=trades.flatMap(item=>{
    const row=dataRecord(item)
    if (!row) return []
    const reference=text(row.trade_id,60)
    const label=text(row.tradingsymbol,120)
    const units=positive(row.quantity)
    const price=positive(row.average_price??row.price)
    const side=text(row.transaction_type,4)
    const timestamp=text(row.fill_timestamp??row.exchange_timestamp,40)
    const exchange=text(row.exchange,10)
    const valueOn=timestamp.slice(0,10)
    if (!reference || !label || units<=0 || !price || !['BUY','SELL'].includes(side) || !Number.isFinite(dayNumber(valueOn)) ||
      valueOn>today || dayNumber(today)-dayNumber(valueOn)>2) return []
    return [{
      kind:'trade',valueOn,amountMinor:moneyRound(units*price*100)*(side==='BUY'?-1:1),
      reference,label,units,priceMinor:moneyRound(price*100),side,exchange,
      basis:[exchange,reference,valueOn],
    }]
  })
  return Promise.all([...normalized,...observedTrades].map(async({basis,...row})=>({ ...row,rowHash:await sha256(JSON.stringify(basis)) })))
}
