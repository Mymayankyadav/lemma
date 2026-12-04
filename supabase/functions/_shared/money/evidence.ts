import { cleanText, dayNumber, moneyInt, sum } from './stats.ts'

export type Method = 'upi' | 'imps' | 'neft' | 'rtgs' | 'card' | 'atm' | 'mandate' | 'interest' | 'cheque' | 'fee' | 'unknown'
export interface Narration {
  method: Method
  reference?: string
  counterparty?: string
  vpa?: string
}

export function decodeNarration(raw: string): Narration {
  const narration = cleanText(raw, 500)
  const vpa = /(?:^|[^\w.])([a-z0-9][a-z0-9._-]{0,127}@[a-z][a-z0-9.-]{1,63})(?![\w@])/i.exec(narration)?.[1].toLowerCase()
  const reference = /(?:\b(?:RRN|UTR|REF(?:ERENCE)?)\s*[:#-]?\s*|[ /-])([a-z]{0,5}\d{6,22})(?=\b|\/)/i.exec(narration)?.[1].toUpperCase()
  const token = /\b(UPI|IMPS|NEFT|RTGS)\b/i.exec(narration)?.[1].toLowerCase()
  if (token) {
    const segments = narration.split(/\s*[/|]\s*|\s+-\s+|(?<=^UPI)-/i)
    const counterparty = segments.slice(1).find(segment =>
      segment && !/^(?:DR|CR|debit|credit|upi|imps|neft|rtgs|p2p|p2m|[a-z]{0,5}\d{6,22})$/i.test(segment) && !segment.includes('@'))
    return {
      method: token as 'upi' | 'imps' | 'neft' | 'rtgs',
      reference, vpa, counterparty: counterparty || (vpa ? vpa.split('@')[0] : undefined),
    }
  }
  if (/\b(ATW|NWD|ATM\s+(?:WDL|WITHDRAWAL))\b/i.test(narration)) return { method: 'atm', reference }
  if (/\b(ACH|NACH|SI|STANDING INSTRUCTION|AUTO\s?PAY)\b/i.test(narration)) return { method: 'mandate', reference }
  if (/\b(INT[. ]*PD|CREDIT INTEREST|INTEREST CREDIT)\b/i.test(narration)) return { method: 'interest' }
  if (/\b(CHQ|CHEQUE)\b/i.test(narration)) return { method: 'cheque', reference }
  if (/\b(SMS CHARGES|BALANCE NON[- ]MAINTENANCE|ANNUAL FEE|LATE FEE|FOREX MARKUP|ATM FEE|GST ON FEES)\b/i.test(narration)) return { method: 'fee' }
  const card = /(?:^|\b)(?:POS|ECOM|CARD PURCHASE)[ /:-]+(.+)/i.exec(narration)
  return card ? { method: 'card', counterparty: card[1], reference } : { method: 'unknown', counterparty: narration, reference }
}

export function parseMinor(raw: string | number): number | null {
  let amount = String(raw).normalize('NFKC').trim()
  if (!amount || /^[-–—]$/.test(amount)) return null
  const debit = /^\(.*\)$/.test(amount) || /\bDR$/i.test(amount)
  amount = amount.replace(/[()]/g, '').replace(/\b(?:CR|DR)$/i, '').trim().replace(/^(?:₹|INR|RS\.?)\s*/i, '')
  const parsed = /^([+-]?)(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.(\d{1,2}))?$/.exec(amount)
  if (!parsed) return null
  const value = 100 * Number(parsed[2].replace(/,/g, '')) + Number((parsed[3] ?? '').padEnd(2, '0'))
  return moneyInt(value) ? (debit || parsed[1] === '-' ? -value : value) : null
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
export function parseStatementDate(raw: string): string | null {
  const value = raw.trim()
  if (Number.isFinite(dayNumber(value))) return value
  const parts = /^(\d{1,2})[-\/. ](\d{1,2}|[a-z]{3,9})[-\/. ,](\d{2}|\d{4})$/i.exec(value)
  if (!parts) return null
  const month = /^\d/.test(parts[2]) ? Number(parts[2]) : MONTHS.indexOf(parts[2].slice(0, 3).toLowerCase()) + 1
  const year = parts[3].length === 2 ? (Number(parts[3]) >= 70 ? '19' : '20') + parts[3] : parts[3]
  const date = `${year}-${String(month).padStart(2, '0')}-${parts[1].padStart(2, '0')}`
  return Number.isFinite(dayNumber(date)) ? date : null
}

export function readDelimited(text: string, separator = ','): string[][] {
  if (text.length > 16 * 1024 * 1024 || separator.length !== 1) throw new RangeError('The statement is too large.')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let afterQuote = false
  const input = text.replace(/^\uFEFF/, '')
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') { field += '"'; index++ }
      else if (char === '"') { quoted = false; afterQuote = true }
      else field += char
      continue
    }
    if (char === separator || char === '\n' || char === '\r') {
      row.push(field.trim())
      field = ''
      afterQuote = false
      if (char === separator) continue
      if (row.some(Boolean)) rows.push(row)
      row = []
      if (char === '\r' && input[index + 1] === '\n') index++
    } else if (char === '"' && !field.trim() && !afterQuote) {
      field = ''
      quoted = true
    } else {
      if (afterQuote && char.trim()) throw new Error('A quoted statement cell contains unexpected text.')
      field += char
    }
  }
  if (quoted) throw new Error('A quoted statement cell did not close.')
  row.push(field.trim())
  if (row.some(Boolean)) rows.push(row)
  return rows
}

export interface StatementHints {
  accountMask?: string
  periodFrom?: string
  periodTo?: string
  openingMinor?: number
  closingMinor?: number
  delimiter?: ',' | ';' | '\t' | '|'
}

export interface StatementRow extends Narration {
  row: number
  on: string
  valueOn: string
  narration: string
  debitMinor: number
  creditMinor: number
  balanceMinor: number
}

export interface ParsedStatement {
  template: string
  accountMask: string | null
  periodFrom: string | null
  periodTo: string | null
  openingMinor: number | null
  closingMinor: number | null
  rows: StatementRow[]
}
export interface ImportProof { id: string; label: string; ok: boolean; row?: number; expected?: number; observed?: number }
export interface StatementParseResult {
  valid: boolean
  statement: ParsedStatement | null
  proofs: ImportProof[]
  tried: string[]
  issue?: string
}

export function proveStatement(statement: ParsedStatement, malformedRow?: number): ImportProof[] {
  const { rows, openingMinor, closingMinor, periodFrom, periodTo, accountMask } = statement
  let balance = openingMinor
  let runningFailure: ImportProof | undefined
  let orderFailure: ImportProof | undefined
  let directionFailure: ImportProof | undefined
  let lastDate = periodFrom ?? ''
  for (const row of rows) {
    if (balance !== null) {
      const expected: number = balance - row.debitMinor + row.creditMinor
      if ((!moneyInt(expected) || row.balanceMinor !== expected) && !runningFailure) {
        runningFailure = { id: 'P1', label: 'Running balance differs', ok: false, row: row.row, expected, observed: row.balanceMinor }
      }
    }
    balance = row.balanceMinor
    if (!orderFailure && (!Number.isFinite(dayNumber(row.on)) || !Number.isFinite(dayNumber(row.valueOn)) ||
      row.on < lastDate || (periodTo !== null && row.on > periodTo))) {
      orderFailure = { id: 'P3', label: 'A row is outside the period or out of order', ok: false, row: row.row }
    }
    lastDate = row.on
    if (!directionFailure && (!moneyInt(row.debitMinor) || !moneyInt(row.creditMinor) ||
      !((row.debitMinor > 0 && row.creditMinor === 0) || (row.creditMinor > 0 && row.debitMinor === 0)))) {
      directionFailure = { id: 'P4', label: 'Every row must have one debit or one credit', ok: false, row: row.row }
    }
  }
  const expected = openingMinor === null ? undefined : openingMinor + sum(rows.map(row => row.creditMinor - row.debitMinor))
  return [
    runningFailure ?? { id: 'P1', label: 'Every running balance closes', ok: moneyInt(openingMinor) && malformedRow === undefined, row: malformedRow },
    { id: 'P2', label: 'Opening balance plus credits less debits equals closing balance',
      ok: moneyInt(expected) && moneyInt(closingMinor) && expected === closingMinor, expected, observed: closingMinor ?? undefined },
    orderFailure ?? { id: 'P3', label: 'Dates are in order within the statement period',
      ok: periodFrom !== null && periodTo !== null && Number.isFinite(dayNumber(periodFrom)) &&
        Number.isFinite(dayNumber(periodTo)) && periodFrom <= periodTo && malformedRow === undefined, row: malformedRow },
    directionFailure ?? { id: 'P4', label: 'Every row has one debit or one credit', ok: malformedRow === undefined, row: malformedRow },
    { id: 'header', label: 'Account mask and statement period are present', ok: accountMask !== null && /^\d{2,6}$/.test(accountMask) && Boolean(periodFrom && periodTo) },
  ]
}

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')
type Columns = 'on' | 'value' | 'narration' | 'reference' | 'debit' | 'credit' | 'balance' | 'amount' | 'direction'
const columns: Record<Columns, string[]> = {
  on: ['date', 'txndate', 'transactiondate', 'trandate', 'postingdate', 'transactionposteddate'],
  value: ['valuedate', 'valdate', 'valueon'],
  narration: ['narration', 'description', 'particulars', 'transactionremarks', 'transactiondescription', 'details', 'remarks'],
  reference: ['chqrefno', 'chqno', 'chequenumber', 'referenceno', 'refno', 'transactionreference', 'chequeno'],
  debit: ['debit', 'withdrawal', 'withdrawalamt', 'withdrawalamount', 'withdrawals', 'withdrawalsinr', 'debitamount', 'debitamountinr', 'withdrawalamtinr', 'withdrawalamountinr'],
  credit: ['credit', 'deposit', 'depositamt', 'depositamount', 'deposits', 'depositsinr', 'creditamount', 'creditamountinr', 'depositamtinr', 'depositamountinr'],
  balance: ['balance', 'closingbalance', 'runningbalance', 'availablebalance', 'balanceinr', 'closingbalanceinr'],
  amount: ['amount', 'transactionamount', 'transactionamountinr', 'amountinr'],
  direction: ['type', 'drcr', 'crdr', 'transactiontype', 'debitcredit'],
}
const bankTemplates = [
  { id: 'hdfc-savings@2', matches: (values: readonly string[]) => values.includes('narration') && values.some(value => value.startsWith('withdrawalamt')), newestFirst: false },
  { id: 'icici-savings@2', matches: (values: readonly string[]) => values.includes('transactionremarks'), newestFirst: false },
  { id: 'sbi-savings@2', matches: (values: readonly string[]) => values.includes('txndate') && values.includes('description'), newestFirst: false },
  { id: 'bank-columns@2', matches: () => true, newestFirst: false },
  { id: 'bank-columns@1', matches: () => true, newestFirst: true },
]

function getMetadata(rows: string[][], headerIndex: number, hints: StatementHints) {
  const extras = rows.filter((row, index) => index < headerIndex ||
    /^(?:closing balance|statement balance|end balance|period to)\s*(?:[:=]|$)/i.test(row[0]))
  let accountMask = hints.accountMask ?? null
  let openingMinor = hints.openingMinor ?? null
  let closingMinor = hints.closingMinor ?? null
  let periodFrom = hints.periodFrom ?? null
  let periodTo = hints.periodTo ?? null
  for (const row of extras) {
    const line = row.join(' ').trim()
    const cell = row.slice(1).join('').trim()
    const balance = (label: RegExp) => label.test(line) ? parseMinor(cell || line.replace(label, '')) : null
    if (openingMinor === null) openingMinor = balance(/^(?:opening balance|start balance|brought forward)\s*[:=]?\s*/i)
    if (closingMinor === null) closingMinor = balance(/^(?:closing balance|end balance|statement balance)\s*[:=]?\s*/i)
    if (!accountMask) accountMask = /^(?:a\/c|account)\s*(?:no\.?|number|mask)?[\s:#=]*(?:[xX*\s-]*)(\d+)[\s]*$/i.exec(line)?.[1].slice(-4) ?? null
    const dates = line.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[-\/. ][a-z0-9]{1,9}[-\/. ]\d{2,4})\b/gi)
    if (!dates?.length) continue
    if (/^(?:statement period|statement from|period|from date)\b/i.test(line)) periodFrom ??= parseStatementDate(dates[0])
    if (/^(?:period to|to date)\b/i.test(line)) periodTo ??= parseStatementDate(dates[0])
    if (dates.length >= 2 && /^(?:statement|period|from date)/i.test(line)) periodTo ??= parseStatementDate(dates[1])
  }
  return { accountMask, openingMinor, closingMinor, periodFrom, periodTo }
}

export function parseStatementRows(table: string[][], hints: StatementHints = {}): StatementParseResult {
  const candidates = table.map(row => row.map(key))
  const headerIndex = candidates.findIndex(values => columns.on.some(value => values.includes(value)) &&
    columns.balance.some(value => values.includes(value)) && columns.narration.some(value => values.includes(value)))
  if (headerIndex < 0) return { valid: false, statement: null, proofs: [], tried: [], issue: 'The statement columns were not found.' }
  const values = candidates[headerIndex]
  const positions = Object.fromEntries(Object.entries(columns).map(([name, options]) =>
    [name, values.findIndex(value => options.includes(value))])) as Record<Columns, number>
  const validColumns = (positions.debit >= 0 && positions.credit >= 0) || positions.amount >= 0
  if (!validColumns) return { valid: false, statement: null, proofs: [], tried: [], issue: 'Debit and credit columns are missing.' }

  const metadata = getMetadata(table, headerIndex, hints)
  const rows: StatementRow[] = []
  let malformed: number | undefined
  for (let index = headerIndex + 1; index < table.length; index++) {
    const row = table[index]
    const get = (column: Columns) => row[positions[column]] ?? ''
    const rawDate = get('on')
    if (!row.some(Boolean) || key(rawDate) === values[positions.on] ||
      /^(?:closing balance|statement balance|end balance|period to|page \d+|total|generated on)(?:\b|$)/i.test(row[0])) continue
    const on = parseStatementDate(rawDate)
    const balanceMinor = parseMinor(get('balance'))
    const narration = cleanText(get('narration'), 500)
    const parsedDebit = parseMinor(get('debit'))
    const parsedCredit = parseMinor(get('credit'))
    const parsedAmount = parseMinor(get('amount'))
    const valueOn = positions.value >= 0 && get('value') ? parseStatementDate(get('value')) : on
    const empty = (value: string) => !value || /^[-–—]$/.test(value)
    if (!on || !valueOn || balanceMinor === null || !narration ||
      (positions.debit >= 0 && parsedDebit === null && !empty(get('debit'))) ||
      (positions.credit >= 0 && parsedCredit === null && !empty(get('credit'))) ||
      (positions.debit < 0 && parsedAmount === null)) {
      malformed ??= index + 1
      continue
    }
    const direction = key(get('direction'))
    const signed = parsedAmount ?? 0
    const debitMinor = positions.debit >= 0 ? Math.abs(parsedDebit ?? 0) :
      direction === 'dr' || direction === 'debit' || (!direction && signed < 0) ? Math.abs(signed) : 0
    const creditMinor = positions.credit >= 0 ? Math.abs(parsedCredit ?? 0) :
      direction === 'cr' || direction === 'credit' || (!direction && signed > 0) ? Math.abs(signed) : 0
    const decoded = decodeNarration(narration)
    const reference = cleanText(get('reference'), 64) || decoded.reference
    rows.push({ ...decoded, reference, on, valueOn, narration, debitMinor, creditMinor, balanceMinor, row: index + 1 })
  }
  const tried: string[] = []
  let best: StatementParseResult | undefined
  for (const template of bankTemplates) {
    if (!template.matches(values)) continue
    const statement = { ...metadata, rows: template.newestFirst ? [...rows].reverse() : rows, template: template.id }
    const proofs = proveStatement(statement, malformed)
    const failed = proofs.filter(proof => !proof.ok)
    tried.push(failed.length ? `${template.id} (${failed[0].id} failed${failed[0].row ? ` at row ${failed[0].row}` : ''})` : template.id)
    const result: StatementParseResult = {
      valid: !failed.length, statement, proofs, tried,
      issue: failed.length ? 'Resolve the highlighted rows or statement details before committing.' : undefined,
    }
    if (result.valid) return result
    if (!best || failed.length < best.proofs.filter(proof => !proof.ok).length) best = result
  }
  return best ?? { valid: false, statement: null, proofs: [], tried, issue: 'No parser recognized the statement.' }
}

export function parseStatementCsv(text: string, hints: StatementHints = {}): StatementParseResult {
  const delim = hints.delimiter ? [hints.delimiter] : [',', '\t', ';', '|']
  for (const delimiter of delim) {
    try {
      const result = parseStatementRows(readDelimited(text, delimiter), hints)
      if (result.statement || hints.delimiter) return result
    } catch (error) {
      if (hints.delimiter || error instanceof RangeError) {
        return { valid: false, statement: null, proofs: [], tried: [], issue: error instanceof Error ? error.message : 'Malformed statement.' }
      }
    }
  }
  return { valid: false, statement: null, proofs: [], tried: [], issue: 'No parser recognized the statement columns.' }
}

export function proveCardStatement(input: {
  previousMinor: number; paymentsMinor: number; purchasesMinor: number; feesMinor: number; interestMinor: number;
  dueMinor: number; statementOn: string; dueOn: string;
}): ImportProof {
  const expected = input.previousMinor - input.paymentsMinor + input.purchasesMinor + input.feesMinor + input.interestMinor
  return {
    id: 'P5', label: 'Card statement activity explains the total due',
    ok: [input.previousMinor, input.paymentsMinor, input.purchasesMinor, input.feesMinor, input.interestMinor, input.dueMinor, expected].every(moneyInt) &&
      input.paymentsMinor >= 0 && input.purchasesMinor >= 0 && input.feesMinor >= 0 && input.interestMinor >= 0 &&
      Math.abs(expected - input.dueMinor) <= 100 && Number.isFinite(dayNumber(input.statementOn)) &&
      Number.isFinite(dayNumber(input.dueOn)) && input.statementOn <= input.dueOn,
    expected, observed: input.dueMinor,
  }
}

export function reconcileStatement(input: {
  statement: ParsedStatement; ledgerOpeningMinor: number; ledgerClosingMinor: number;
  entryIds: readonly string[]; links: readonly { row: number; entryId: string }[];
  explanations?: Readonly<Record<string, string>>;
}) {
  const entries = new Set(input.entryIds)
  const statementRows = new Set(input.statement.rows.map(row => row.row))
  const rowCounts = new Map<number, number>()
  const entryCounts = new Map<string, number>()
  for (const link of input.links) {
    if (!entries.has(link.entryId) || !statementRows.has(link.row)) continue
    rowCounts.set(link.row, (rowCounts.get(link.row) ?? 0) + 1)
    entryCounts.set(link.entryId, (entryCounts.get(link.entryId) ?? 0) + 1)
  }
  const unmatchedRows = input.statement.rows.filter(row => rowCounts.get(row.row) !== 1).map(row => row.row)
  const unmatchedEntries = [...entries].filter(id => entryCounts.get(id) !== 1)
  const openingDifferenceMinor = input.statement.openingMinor === null ? null : input.ledgerOpeningMinor - input.statement.openingMinor
  const differenceMinor = input.statement.closingMinor === null ? null : input.ledgerClosingMinor - input.statement.closingMinor
  const unresolved = [
    ...(openingDifferenceMinor !== 0 ? ['opening'] : []),
    ...(differenceMinor !== 0 ? ['closing'] : []),
    ...unmatchedRows.map(row => `row:${row}`),
    ...unmatchedEntries.map(id => `entry:${id}`),
  ]
  const status = !unresolved.length ? 'balanced' : unresolved.every(id => input.explanations?.[id]?.trim()) ? 'explained' : 'open'
  return { status, openingDifferenceMinor, differenceMinor, unmatchedRows, unmatchedEntries }
}

export async function sha256(bytes: Uint8Array<ArrayBuffer> | string) {
  const digest = await crypto.subtle.digest('SHA-256', typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function safeCsvCell(value: string | number): string {
  const text = String(value)
  const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@]/u.test(text) ? "'" + text : text
  return /[,\r\n"]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe
}
