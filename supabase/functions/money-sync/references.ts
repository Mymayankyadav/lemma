import {dayNumber} from '../_shared/money/stats.ts'
import {iimaMonthlySource, type MonthlyFactorRow} from '../_shared/money/risk.ts'

const domains: Record<string,readonly string[]> = {
  amfi:['amfiindia.com'], nse:['nseindia.com'], bse:['bseindia.com'], amc:[],
  rbi:['rbi.org.in'], mospi:['mospi.gov.in'], nifty_indices:['niftyindices.com','nseindia.com'],
}
const object = (value:unknown):Record<string,unknown>|null =>
  value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown>:null

/** Source bytes are signed by the operator's exact configured reference exporter. */
export async function verifyReferenceSignature(bytes: Uint8Array<ArrayBuffer>, signature: string, secret: string): Promise<boolean> {
  if(!/^[a-f0-9]{64}$/i.test(signature)||secret.length<32) return false
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify'])
  const supplied=Uint8Array.from(signature.match(/../g)!.map(n=>Number.parseInt(n,16)))
  return crypto.subtle.verify('HMAC',key,supplied,bytes)
}

const allowedHost = (host:string,allowed:readonly string[]) => allowed.some(domain=>host===domain||host.endsWith('.'+domain))
const approvedUrl = (value:string,provider:string,amcHosts:readonly string[]) => {
  try {
    const url=new URL(value)
    const approved=provider==='amc'?amcHosts:domains[provider]
    return !!approved && url.protocol==='https:' && !url.username && !url.password && !url.port &&
      allowedHost(url.hostname,approved)
  } catch { return false }
}

export function validateIimaPacket(value:unknown) {
  const packet=object(value)
  if(!packet||packet.provider!=='iima'||typeof packet.release!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(packet.release)||
    packet.sourceUrl!==iimaMonthlySource(packet.release)||!Array.isArray(packet.rows)||packet.rows.length<36||packet.rows.length>600) return null
  const keys=['riskFree','market','size','value','momentum'] as const
  const rows:MonthlyFactorRow[]=[]
  const seen=new Set<string>()
  for(const value of packet.rows) {
    const row=object(value)
    if(!row||typeof row.on!=='string'||!row.on.endsWith('-01')||!Number.isFinite(dayNumber(row.on))||
      row.on.slice(0,7)>packet.release||seen.has(row.on)||keys.some((key,index)=>
        typeof row[key]!=='number'||!Number.isFinite(row[key])||Math.abs(Number(row[key]))>(index===0?.2:2))) return null
    seen.add(row.on)
    rows.push({on:row.on,...Object.fromEntries(keys.map(key=>[key,Number(Number(row[key]).toFixed(12))]))} as MonthlyFactorRow)
  }
  return {sourceUrl:packet.sourceUrl,release:packet.release,rows}
}

export function validateReferencePacket(value:unknown,amcHosts:readonly string[] = []) {
  const packet=object(value)
  if (!packet || typeof packet.provider!=='string' || !Object.hasOwn(domains,packet.provider) ||
    typeof packet.sourceUrl!=='string' || packet.sourceUrl.length>500 || !approvedUrl(packet.sourceUrl,packet.provider,amcHosts)) return null
  const quotes=packet.quotes
  const exposures=packet.exposures
  const corporateActions=packet.corporateActions
  const history=packet.history===undefined?null:object(packet.history)
  if ((quotes!==undefined&&(!Array.isArray(quotes)||quotes.length>4000)) ||
    (exposures!==undefined&&(!Array.isArray(exposures)||exposures.length>4000)) ||
    (corporateActions!==undefined&&(!Array.isArray(corporateActions)||corporateActions.length>500||
      !['nse','bse'].includes(packet.provider))) ||
    (packet.history!==undefined&&(!history||!Array.isArray(history.rows)||history.rows.length>360)) ||
    (!(Array.isArray(quotes)&&quotes.length) && !(Array.isArray(exposures)&&exposures.length) &&
      !(Array.isArray(corporateActions)&&corporateActions.length) && !history)) return null
  if(Array.isArray(quotes)&&quotes.some(value=>{
    const row=object(value)
    return !row || typeof row.on!=='string' || !Number.isFinite(dayNumber(row.on)) ||
      !(typeof row.price==='number'||typeof row.price==='string'&&/^\d{1,14}(?:\.\d{1,10})?$/.test(row.price)) ||
      !Number.isFinite(Number(row.price)) || Number(row.price)<=0
  })) return null
  if(Array.isArray(exposures)&&exposures.some(value=>{
    const row=object(value)
    return !row || typeof row.on!=='string' || !Number.isFinite(dayNumber(row.on)) ||
      typeof row.weight!=='number'||!Number.isFinite(row.weight)||row.weight<0||row.weight>1
  })) return null
  if(Array.isArray(corporateActions)&&corporateActions.some(value=>{
    const row=object(value)
    return !row || typeof row.isin!=='string'||!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(row.isin)||
      !['split','bonus','dividend','rights','merger','demerger'].includes(String(row.kind))||
      typeof row.reference!=='string'||!row.reference.trim()||row.reference.length>160||
      typeof row.exOn!=='string'||!Number.isFinite(dayNumber(row.exOn))||
      ['recordOn','payOn'].some(key=>row[key]!==undefined&&(typeof row[key]!=='string'||!Number.isFinite(dayNumber(row[key]))))||
      row.dividendMinor!==undefined&&(!Number.isSafeInteger(row.dividendMinor)||Number(row.dividendMinor)<=0)||
      ['ratioAfter','ratioBefore'].some(key=>row[key]!==undefined&&!(Number(row[key])>0&&Number.isFinite(Number(row[key]))))
  })) return null
  if(history&&Array.isArray(history.rows)&&history.rows.some(value=>{
    const row=object(value)
    return !row||typeof row.on!=='string'||!Number.isFinite(dayNumber(row.on)) || !Array.isArray(row.returns)||row.returns.length!==4||
      row.returns.some(value=>typeof value!=='number'||!Number.isFinite(value)||value<=-1||value>10)||
      typeof row.cpi!=='number'||!Number.isFinite(row.cpi)||row.cpi<=-1||row.cpi>1
  })) return null
  return {provider:packet.provider,sourceUrl:packet.sourceUrl,quotes,exposures,corporateActions,...(history?{history}:{})}
}
