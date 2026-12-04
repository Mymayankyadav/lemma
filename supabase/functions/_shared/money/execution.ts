import { sha256 } from './evidence.ts'
import { cleanText, moneyAdd, moneyInt, moneyRound, positiveMoney } from './stats.ts'

export interface TrustedPayee {
  id: string
  vpa: string
  label: string
  origin: 'saved' | 'scanned_qr'
}

export const validVpa = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{1,99}@[A-Za-z0-9][A-Za-z0-9.-]{1,59}$/.test(value)

export function parseUpiQr(text: string) {
  if (text.length > 2000 || !/^upi:\/\/pay\?/i.test(text)) return null
  const url = new URL(text)
  const aliases = url.searchParams.getAll('pa')
  const name = url.searchParams.getAll('pn')
  if (url.protocol !== 'upi:' || url.hostname !== 'pay' || url.username || url.password || url.port ||
    url.pathname || url.hash || aliases.length !== 1 || name.length > 1 || !validVpa(aliases[0]) ||
    url.searchParams.getAll('cu').length > 1 || (url.searchParams.has('cu') && url.searchParams.get('cu') !== 'INR')) return null
  return { vpa: aliases[0].toLowerCase(), label: cleanText(name[0] ?? aliases[0], 120) || aliases[0], origin: 'scanned_qr' as const }
}

export interface HandoffGuard {
  enabled: boolean
  channel: 'app' | 'chat'
  decisionId: string | null
  decisionWatermark: string
  currentWatermark: string
  validUntil: string
  now: string
  amountMinor: number
  safeToSpendMinor: number | null
  hardRulesPass: boolean
  kind: 'upi' | 'kite_basket'
  payeeId?: string
  allowedPayeeIds?: ReadonlySet<string>
  planAccepted?: boolean
  spendingAlreadyMinor?: number
  appLockVerified?: boolean
  caps?: { upiMinor?: number; upiDailyMinor?: number; basketMinor?: number }
}

export function guardHandoff(input: HandoffGuard) {
  if (input.channel !== 'app' || !input.enabled) return { status: 'unavailable' as const }
  if (!input.decisionId || !input.currentWatermark || input.decisionWatermark !== input.currentWatermark) return { status: 'stale' as const }
  if (!Number.isFinite(Date.parse(input.validUntil)) || !Number.isFinite(Date.parse(input.now)) ||
    Date.parse(input.validUntil) <= Date.parse(input.now)) return { status: 'expired' as const }
  if (!positiveMoney(input.amountMinor)) return { status: 'invalid_amount' as const }
  if (!moneyInt(input.safeToSpendMinor) || input.amountMinor > input.safeToSpendMinor) return { status: 'reserve' as const }
  if (!input.hardRulesPass) return { status: 'policy' as const }
  if (input.kind === 'upi' && (!input.payeeId || !input.allowedPayeeIds?.has(input.payeeId))) return { status: 'payee' as const }
  if (input.kind === 'kite_basket' && !input.planAccepted) return { status: 'unaccepted_plan' as const }
  const spent = input.spendingAlreadyMinor ?? 0
  const limit = input.kind === 'upi' ? input.caps?.upiMinor ?? 1_000_000 : input.caps?.basketMinor ?? 20_000_000
  const daily = input.caps?.upiDailyMinor ?? 2_500_000
  if (![limit,daily].every(value => moneyInt(value) && value >= 0) || !moneyInt(spent) || spent < 0) {
    return { status: 'configuration' as const }
  }
  const above = input.amountMinor > limit ||
    (input.kind === 'upi' && (spent >= daily || input.amountMinor > daily - spent))
  if (above && !input.appLockVerified) return { status: 'app_lock' as const }
  return { status: 'allowed' as const }
}

export function executionReference(executionId: string): string {
  if (!/^[A-Za-z0-9-]{6,64}$/.test(executionId)) throw new RangeError('Invalid execution identifier')
  return 'LM' + executionId.replace(/-/g,'').slice(0,18).toUpperCase()
}

function rupeeAmount(minor: number): string {
  const paise = BigInt(minor)
  return `${paise / 100n}.${String(paise % 100n).padStart(2,'0')}`
}

export function upiIntent(input: { payee: TrustedPayee; amountMinor: number; note?: string; executionId: string }) {
  const payee = input.payee
  if (!payee.id || !validVpa(payee.vpa) || !['saved','scanned_qr'].includes(payee.origin) || !positiveMoney(input.amountMinor)) {
    throw new RangeError('Invalid trusted payment details')
  }
  const name = cleanText(payee.label,120)
  if (!name) throw new RangeError('A saved payee name is required')
  const note = [...cleanText(input.note ?? '',150)].slice(0,50).join('')
  const reference = executionReference(input.executionId)
  const fields = new URLSearchParams({ pa:payee.vpa, pn:name, am:rupeeAmount(input.amountMinor), cu:'INR', tn:note, tr:reference })
  return { url: 'upi://pay?' + fields.toString(), reference, payeeVpa: payee.vpa, amount: fields.get('am')! }
}

export interface AcceptedBrokerLeg {
  exchange: 'NSE' | 'BSE'
  symbol: string
  side: 'BUY' | 'SELL'
  units: number
  priceMinor: number
}

export const kiteBasketUrl = 'https://kite.zerodha.com/connect/basket'
export const kiteHandoffTag = /^LM[A-F0-9]{14}$/

export function buildKiteBasket(input: { orders: readonly AcceptedBrokerLeg[]; publicKey: string; reference: string }) {
  if (!/^[A-Za-z0-9]{6,64}$/.test(input.publicKey) || !kiteHandoffTag.test(input.reference) ||
    !input.orders.length || input.orders.length > 20) {
    throw new RangeError('Invalid basket instructions')
  }
  const orders = input.orders.map(order => {
    if (!['NSE','BSE'].includes(order.exchange) || !['BUY','SELL'].includes(order.side) ||
      !/^[A-Z0-9][A-Z0-9&_.-]{0,34}$/.test(order.symbol) || !Number.isSafeInteger(order.units) ||
      order.units <= 0 || !positiveMoney(order.priceMinor)) throw new RangeError('Invalid investment order instruction')
    return {
      variety: 'regular', exchange:order.exchange, tradingsymbol:order.symbol, transaction_type:order.side,
      order_type:'LIMIT', product:'CNC', quantity:order.units, price: order.priceMinor / 100,
      readonly:true,tag:input.reference,
    } as const
  })
  return {
    target:kiteBasketUrl, fields:{ api_key:input.publicKey, data:JSON.stringify(orders) }, orders,
    notionalMinor:moneyAdd(...input.orders.map(order => moneyRound(order.units * order.priceMinor))),
  }
}

const escapeHtml = (value: string) => value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/"/g,'&quot;').replace(/'/g,'&#39;')

export function basketHandoffPage(input: Parameters<typeof buildKiteBasket>[0]) {
  const { target, fields } = buildKiteBasket(input)
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">',
    '<meta name="referrer" content="no-referrer"><title>Review basket in Kite</title></head><body>',
    `<form method="post" action="${target}"><input type="hidden" name="api_key" value="${escapeHtml(fields.api_key)}">`,
    `<input type="hidden" name="data" value="${escapeHtml(fields.data)}">`,
    '<h1>Review basket in Kite</h1><p>Kite opens the order review screen.</p>',
    '<button type="submit">Continue to Kite</button></form></body></html>',
  ].join('')
}

export function canonicalCart(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonicalCart).join(',') + ']'
  if (typeof value === 'object' && value !== null && [Object.prototype,null].includes(Object.getPrototypeOf(value))) {
    const record = value as Record<string,unknown>
    return '{' + Object.keys(record).sort().map(key => JSON.stringify(key) + ':' + canonicalCart(record[key])).join(',') + '}'
  }
  throw new TypeError('Cart contains unsupported data')
}

export function cartDigest(cart: unknown): Promise<string> { return sha256(canonicalCart(cart)) }

export type ExecutionStatus = 'prepared' | 'handed_off' | 'observed' | 'mismatch' | 'reconciled' | 'expired' | 'cancelled'
const transitions: Readonly<Record<ExecutionStatus,readonly ExecutionStatus[]>> = {
  prepared:['handed_off','expired','cancelled'], handed_off:['observed','expired','cancelled'],
  observed:['reconciled','mismatch'], mismatch:['reconciled'], reconciled:[], expired:[], cancelled:[],
}
export function executionTransition(from: ExecutionStatus, to: ExecutionStatus): ExecutionStatus | null {
  return from === to || transitions[from].includes(to) ? to : null
}

export interface PaymentObservation {
  id: string; at: string; amountMinor: number; direction: 'debit' | 'credit'; payeeVpa?: string; payeeId?: string;
  reference?: string; grade: 'reported' | 'alert' | 'confirmed';
}

export function reconcileUpi(input: {
  expected: { amountMinor: number; payee: TrustedPayee; reference: string; handedOffAt: string };
  observations: readonly PaymentObservation[]; now: string;
}) {
  const handedOff = Date.parse(input.expected.handedOffAt)
  const now = Date.parse(input.now)
  if (!Number.isFinite(handedOff) || !Number.isFinite(now) || now < handedOff) throw new RangeError('Invalid handoff timeline')
  const candidates = input.observations.filter(row => {
    const delta = Date.parse(row.at) - handedOff
    return row.grade !== 'reported' && row.direction === 'debit' && delta >= 0 && delta <= 30 * 60000 &&
      Date.parse(row.at) <= now
  })
  const exactRef = (row: PaymentObservation) => row.reference?.toUpperCase() === input.expected.reference.toUpperCase()
  const trustedPayee = (row: PaymentObservation) => row.payeeId === input.expected.payee.id ||
    row.payeeVpa?.toLowerCase() === input.expected.payee.vpa.toLowerCase()
  const matches = candidates.filter(row => (!row.reference || exactRef(row)) && trustedPayee(row) && row.amountMinor === input.expected.amountMinor)
    .sort((a,b)=>Number(exactRef(b))-Number(exactRef(a)) || Number(b.grade==='confirmed')-Number(a.grade==='confirmed'))
  if (matches.length === 1 || (matches.length > 1 && exactRef(matches[0]) && !exactRef(matches[1]))) {
    return { status:'reconciled' as const, observationId:matches[0].id, grade:matches[0].grade }
  }
  const mismatches = candidates.filter(exactRef)
  if (!matches.length && mismatches.length === 1) {
    const row = mismatches[0]
    return { status:'mismatch' as const, observationId:row.id,
      difference: !trustedPayee(row) ? 'payee' as const : 'amount' as const }
  }
  const age = now - handedOff
  return age >= 3 * 86400000 ? { status:'expired' as const } : { status:'handed_off' as const, reviewDue:age >= 600000, ambiguous:matches.length > 1 }
}

export function reconcileBrokerFills(input: {
  orders: readonly AcceptedBrokerLeg[];
  trades: readonly { id: string; exchange: string; symbol: string; side: string; units: number; at: string; basketReference?: string }[];
  handedOffAt: string; basketReference?: string; now: string;
}) {
  const from = Date.parse(input.handedOffAt)
  const end = Date.parse(input.now)
  if (!Number.isFinite(end) || !Number.isFinite(from) || end < from) throw new RangeError('Invalid basket timeline')
  const matched = new Set<string>()
  return input.orders.map(order => {
    const fills = input.trades.filter(trade => {
      if (matched.has(trade.id) || trade.exchange !== order.exchange || trade.symbol !== order.symbol || trade.side !== order.side ||
        !Number.isSafeInteger(trade.units) || trade.units <= 0 || !Number.isFinite(Date.parse(trade.at)) ||
        Date.parse(trade.at) < from || Date.parse(trade.at) > Math.min(end,from+3*86400000)) return false
      if (input.basketReference && trade.basketReference && input.basketReference !== trade.basketReference) return false
      matched.add(trade.id)
      return true
    })
    const filled = fills.reduce((units,row)=>moneyAdd(units,row.units),0)
    return {
      order, filled, tradeIds:fills.map(row=>row.id),
      status: filled === order.units ? 'reconciled' as const : filled > order.units ? 'mismatch' as const :
        filled > 0 ? 'observed' as const : end-from >= 3*86400000 ? 'expired' as const : 'handed_off' as const,
    }
  })
}
