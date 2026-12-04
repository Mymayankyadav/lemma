import { parseStatementDate } from '../_shared/money/evidence.ts'
import { validIsin } from '../_shared/money/investment-evidence.ts'
import { cleanText, dayNumber } from '../_shared/money/stats.ts'

export const amfiHistoryBytes = 16 * 1024 * 1024
const endpoint = 'https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx'
const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const amfiDate = (on: string) => `${on.slice(8,10)}-${months[Number(on.slice(5,7))-1]}-${on.slice(0,4)}`

type Scheme = { code: string; isin: string }
export interface AmfiHistoryWindow {
  from: string
  through: string
  schemeType?: 'open' | 'closed' | 'interval'
  schemes: Scheme[]
}

export function amfiHistoryWindow(value: Record<string,unknown> | null, today: string): AmfiHistoryWindow | null {
  if (!value || typeof value.from!=='string' || typeof value.through!=='string' || value.through>today ||
    !Array.isArray(value.schemes) || value.schemes.length<1 || value.schemes.length>100) return null
  const days = dayNumber(value.through) - dayNumber(value.from) + 1
  if (!Number.isFinite(days) || days<1 || days>90 ||
    (value.schemeType!==undefined && !['open','closed','interval'].includes(String(value.schemeType)))) return null
  if (value.schemes.some(row=>!row || typeof row!=='object'||typeof row.code!=='string'||!/^[0-9]{3,10}$/.test(row.code)||
    typeof row.isin!=='string'||!validIsin(row.isin)) || new Set(value.schemes.map(row=>row.isin)).size!==value.schemes.length) return null
  return { from:value.from,through:value.through,schemeType:value.schemeType as AmfiHistoryWindow['schemeType'],
    schemes:value.schemes.map(({code,isin})=>({code,isin})) }
}

export function amfiHistoryUrl(window: AmfiHistoryWindow): URL {
  const url = new URL(endpoint)
  url.searchParams.set('frmdt',amfiDate(window.from))
  url.searchParams.set('todt',amfiDate(window.through))
  if (window.schemeType) url.searchParams.set('tp',String({open:1,closed:2,interval:3}[window.schemeType]))
  return url
}

const pricing = (value: string) => /^\d{1,10}(?:\.\d{1,10})?$/.test(value) && Number(value)>0
const normalized = (value: string) => value.trim().toLowerCase().replace(/\s+/g,' ')
const decimalKey = (value: string) => value.includes('.') ? value.replace(/0+$/,'').replace(/\.$/,'') : value
const keyFor = (code: string,isin: string) => `${code}:${isin}`

export function parseAmfiHistory(text: string,window: AmfiHistoryWindow) {
  if (text.length>amfiHistoryBytes) return {ok:false as const,reason:'source_size'}
  const lines = text.replace(/^\uFEFF/,'').split(/\r?\n/)
  const header = lines.findIndex(line=>line.includes(';'))
  const cells = lines[header]?.split(';').map(normalized)
  if (!cells||cells.length!==8||cells[0]!=='scheme code'||cells[1]!=='scheme name'||
    !cells[2].includes('isin')||!cells[3].includes('isin')||cells[4]!=='net asset value'||
    cells[5]!=='repurchase price'||cells[6]!=='sale price'||cells[7]!=='date') return {ok:false as const,reason:'source_header'}
  const requested = new Set(window.schemes.map(row=>keyFor(row.code,row.isin)))
  const found = new Set<string>()
  const rows = new Map<string,{scheme_code:string;isin:string;price_day:string;nav:string}>()
  for(let index=header+1;index<lines.length;index++) {
    const raw=lines[index]
    if(!/^\s*\d{3,10};/.test(raw)) continue
    const columns=raw.split(';').map(cell=>cell.trim())
    const [code,name,first,second,nav,,,day]=columns
    const matched=[...new Set([first,second])].filter(isin=>requested.has(keyFor(code,isin)))
    if(!matched.length||/^(?:N\/?A|-)$/i.test(nav??'')) continue
    const on=parseStatementDate(day??'')
    if(columns.length!==8||!on||on<window.from||on>window.through||!cleanText(name)||!pricing(nav??'')) {
      return {ok:false as const,reason:'source_drift'}
    }
    for(const isin of matched) {
      const key=keyFor(code,isin)
      const identity=`${key}:${on}`
      const previous=rows.get(identity)
      if(previous&&decimalKey(previous.nav)!==decimalKey(nav)) return {ok:false as const,reason:'source_conflict'}
      found.add(key)
      rows.set(identity,{scheme_code:code,isin,price_day:on,nav})
    }
  }
  if(!rows.size) return {ok:false as const,reason:'source_no_matching_rows'}
  return {ok:true as const,rows:[...rows.values()],missing:window.schemes.filter(row=>!found.has(keyFor(row.code,row.isin)))}
}
