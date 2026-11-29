import { parseMinor, parseStatementDate, readDelimited } from './evidence.ts'
import type { ImportProof } from './evidence.ts'
import { cleanText, dayNumber, moneyAdd, moneyInt, moneyRound, positiveMoney, sum } from './stats.ts'

export const validIsin = (value: string) => /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(value)
export interface CasTransaction {
  on: string; kind: 'buy' | 'sell' | 'switch_in' | 'switch_out' | 'dividend' | 'reinvest' | 'other';
  amountMinor: number; units: number; navMinor: number; balanceUnits?: number; stampDutyMinor?: number; text?: string;
}
export interface CasFolio {
  isin: string; scheme: string; folio: string; openingUnits: number; closingUnits: number;
  navMinor: number; valuationMinor: number; transactions: CasTransaction[];
}

function exactUnits(amount: number): number { return moneyRound(amount * 1_000_000) }

export function proveCasFolio(folio: CasFolio): ImportProof[] {
  const allNumeric = [folio.openingUnits,folio.closingUnits,folio.navMinor].every(value => Number.isFinite(value) && value >= 0)
  if (!validIsin(folio.isin) || !folio.folio || !folio.scheme || !allNumeric || !moneyInt(folio.valuationMinor) || folio.valuationMinor < 0) {
    return [{ id:'header', label:'Folio, ISIN and holdings totals are required', ok:false }]
  }
  let units = exactUnits(folio.openingUnits)
  let issue: number | undefined
  let mismatch: number | undefined
  let previous = ''
  for (const [index,row] of folio.transactions.entries()) {
    if (!Number.isFinite(dayNumber(row.on)) || row.on < previous || !Number.isFinite(row.units) ||
      !moneyInt(row.amountMinor) || !Number.isFinite(row.navMinor) || row.navMinor < 0 ||
      !moneyInt(row.stampDutyMinor ?? 0) || (row.stampDutyMinor ?? 0) < 0) {
      issue ??= index+1
      continue
    }
    previous = row.on
    units = moneyAdd(units,exactUnits(row.units))
    if (units < -1000 || (row.balanceUnits !== undefined && (!Number.isFinite(row.balanceUnits) ||
      Math.abs(units-exactUnits(row.balanceUnits))>1000))) issue ??= index+1
    const allottedMinor = moneyRound(Math.abs(row.units) * row.navMinor)
    const target = Math.abs(row.amountMinor) - (row.stampDutyMinor ?? 0)
    if ((row.kind === 'dividend' && row.units !== 0) || (row.kind !== 'dividend' && (row.units === 0 || Math.abs(allottedMinor-target)>100))) {
      mismatch ??= index+1
    }
  }
  const expected = moneyRound(folio.closingUnits * folio.navMinor)
  return [
    { id:'P6', label:'Opening units plus transactions equal closing units',
      ok:issue===undefined && Math.abs(units-exactUnits(folio.closingUnits))<=1000, row:issue,
      expected:units/1_000_000, observed:folio.closingUnits },
    { id:'P7', label:'Closing units and NAV equal valuation', ok:Math.abs(expected-folio.valuationMinor)<=100, expected, observed:folio.valuationMinor },
    { id:'P8', label:'Transaction units and NAV explain amounts after stamp duty', ok:mismatch===undefined && issue===undefined, row:mismatch ?? issue },
  ]
}

export function allotmentUnits(input: { amountMinor: number; stampDutyMinor: number; navMinor: number; decimals?: number }) {
  if (!positiveMoney(input.amountMinor) || !moneyInt(input.stampDutyMinor) || input.stampDutyMinor < 0 ||
    input.stampDutyMinor >= input.amountMinor || !Number.isFinite(input.navMinor) || input.navMinor <= 0) return null
  const decimals = input.decimals ?? 3
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 6) return null
  const scale = 10 ** decimals
  return moneyRound((input.amountMinor - input.stampDutyMinor) / input.navMinor * scale) / scale
}

export function proveDepositoryCas(holdings: readonly { isin: string; units: number; priceMinor: number; valueMinor: number }[], totalMinor: number): ImportProof {
  const expected = moneyAdd(...holdings.map(row=>row.valueMinor))
  const bad = holdings.findIndex(row=>!validIsin(row.isin) || !Number.isFinite(row.units+row.priceMinor) ||
    row.units < 0 || row.priceMinor < 0 || Math.abs(row.valueMinor-moneyRound(row.units*row.priceMinor))>100)
  return { id:'P9',label:'Depository holdings add to the stated total',
    ok:bad<0 && moneyInt(totalMinor) && Math.abs(expected-totalMinor)<=100,row:bad<0?undefined:bad+1,expected,observed:totalMinor }
}

export interface TradebookRow {
  id: string; on: string; isin: string; symbol: string; exchange: string; side: 'BUY' | 'SELL';
  units: number; priceMinor: number; feeMinor: number; netMinor: number;
}

export function proveTradebookTrade(row: TradebookRow): ImportProof {
  const gross = moneyRound(row.units * row.priceMinor)
  const expected = moneyAdd(gross,row.side==='BUY' ? row.feeMinor : -row.feeMinor)
  const ok = positiveMoney(row.netMinor) && moneyInt(row.feeMinor) && row.feeMinor>=0 && Math.abs(expected-row.netMinor)<=1 &&
    Number.isFinite(dayNumber(row.on)) && validIsin(row.isin) && Number.isFinite(row.units) && row.units>0 && positiveMoney(row.priceMinor)
  return { id:'P10',label:'Quantity, price and charges explain the trade total',ok,expected,observed:row.netMinor }
}

export function parseTradebook(text: string) {
  const rows = readDelimited(text)
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g,'')
  const header = rows.findIndex(row => row.map(normalize).includes('tradeid') && row.map(normalize).includes('isin'))
  if (header < 0) return { trades:[],proofs:[],valid:false }
  const columns = rows[header].map(normalize)
  const trades: TradebookRow[] = []
  const proofs: ImportProof[] = []
  const ids = new Set<string>()
  for (let index=header+1;index<rows.length;index++) {
    const row = rows[index]
    const get = (...keys: string[]) => row[columns.findIndex(column=>keys.includes(column))] ?? ''
    const id = cleanText(get('tradeid'),80)
    const on = parseStatementDate(get('tradedate','date'))
    const side = get('tradetype','side','transactiontype').toUpperCase()
    const units = Number(get('quantity','qty'))
    const priceMinor = parseMinor(get('price','tradeprice'))
    const amount = parseMinor(get('netamount','nettotal'))
    const fees = parseMinor(get('charges','totalcharges','fees')) ?? 0
    if (!id || !on || ids.has(id) || (side!=='BUY' && side!=='SELL') || priceMinor===null ||
      !Number.isFinite(units) || units<=0) { proofs.push({id:'P10',label:'Trade row could not be read',ok:false,row:index+1}); continue }
    ids.add(id)
    const trade: TradebookRow = { id,on,side,units,priceMinor,feeMinor:fees,netMinor:Math.abs(amount ?? 0),
      isin:get('isin').toUpperCase(),symbol:cleanText(get('symbol','tradingsymbol'),80),exchange:cleanText(get('exchange'),12) }
    if (amount===null) {
      proofs.push({id:'P10',label:'Read trade with its ID. Contract note total required to verify charges.',ok:false,row:index+1})
    } else proofs.push({...proveTradebookTrade(trade),row:index+1})
    trades.push(trade)
  }
  return {trades,proofs,valid:trades.length>0 && proofs.every(proof=>proof.ok)}
}

export interface EpfMonth {
  month: string; employeeMinor: number; employerMinor: number; epsMinor: number;
  employeeClosingMinor: number; employerClosingMinor: number; employeeInterestMinor?: number; employerInterestMinor?: number;
}
export function proveEpfPassbook(input: { openingEmployeeMinor: number; openingEmployerMinor: number; months: readonly EpfMonth[] }) {
  let employee = input.openingEmployeeMinor
  let employer = input.openingEmployerMinor
  let last = ''
  const proofs = input.months.map((row,index): ImportProof => {
    const valid = [row.employeeMinor,row.employerMinor,row.epsMinor,row.employeeClosingMinor,row.employerClosingMinor,
      row.employeeInterestMinor??0,row.employerInterestMinor??0].every(moneyInt) &&
      Number.isFinite(dayNumber(row.month+'-01')) && row.month>last && row.epsMinor>=0
    const rowNumber=index+1
    last=row.month
    if (!valid) return { id:'P11',label:'Passbook month could not be read',ok:false,row:rowNumber }
    const expectedEmployee = moneyAdd(employee,row.employeeMinor,row.employeeInterestMinor??0)
    const expectedEmployer = moneyAdd(employer,row.employerMinor,row.employerInterestMinor??0)
    employee=row.employeeClosingMinor
    employer=row.employerClosingMinor
    return { id:'P11',label:'Employee and employer balances close separately, excluding EPS',
      ok:expectedEmployee===employee && expectedEmployer===employer, row:rowNumber,
      expected:moneyAdd(expectedEmployee,expectedEmployer),observed:moneyAdd(employee,employer) }
  })
  return { proofs, valid:proofs.length>0&&proofs.every(proof=>proof.ok), employeeClosingMinor:employee,employerClosingMinor:employer }
}

export function proveReceipt(input: { lineMinor: readonly number[]; taxMinor?: number; discountMinor?: number; totalMinor: number }): ImportProof {
  const expected=moneyAdd(...input.lineMinor,input.taxMinor??0,-(input.discountMinor??0))
  return { id:'P12',label:'Receipt lines plus taxes less discounts equal total',
    ok:positiveMoney(input.totalMinor) && input.lineMinor.length>0 && Math.abs(expected-input.totalMinor)<=100,expected,observed:input.totalMinor }
}

export interface NavPrice { schemeCode: string; isin: string; scheme: string; nav: string; on: string }
export const amfiNavUrl = 'https://portal.amfiindia.com/spages/NAVAll.txt'

export function parseAmfiNav(text: string, previousSchemeCount?: number) {
  if (text.length > 16*1024*1024) return { ok:false as const, reason:'source_size' as const, rows:[] }
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/)
  const heading=lines.find(line=>line.includes(';'))?.split(';').map(value=>value.trim().toLowerCase())
  const columns = heading?.length === 8 && heading[4] === 'plan' && heading[5] === 'option' ? [6,7]
    : heading?.length === 6 ? [4,5] : null
  if (!heading || !columns || heading[0]!=='scheme code' ||
    !heading[1].includes('isin') || !heading[2].includes('isin') || heading[3]!=='scheme name' ||
    heading[columns[0]]!=='net asset value' || heading[columns[1]]!=='date') return { ok:false as const,reason:'source_header' as const,rows:[] }
  const rows: NavPrice[] = []
  const schemes = new Set<string>()
  let malformed = 0
  for (const line of lines) {
    if (!/^\s*\d+;/.test(line)) continue
    const cells = line.split(';').map(cell=>cell.trim())
    const [code,first,second,label] = cells
    const [nav,date] = columns.map(index => cells[index])
    if (/^(?:N\/?A|-)$/i.test(nav ?? '')) continue
    const on = parseStatementDate(date ?? '')
    if (!/^\d{3,10}$/.test(code) || !label || !nav || !/^\d{1,10}(?:\.\d{1,10})?$/.test(nav) ||
      Number(nav)<=0 || !on) { malformed++;continue }
    const isins=[...new Set([first,second].filter(value=>value&&validIsin(value)))]
    if (!isins.length) continue
    schemes.add(code)
    for (const isin of isins) rows.push({schemeCode:code,isin,scheme:cleanText(label,160),nav,on})
  }
  const count=schemes.size
  const prior=previousSchemeCount??0
  if (!count || (prior>0 && Math.abs(count-prior)>prior*.1) || malformed>Math.max(2,count*.01)) {
    return { ok:false as const,reason:'source_drift' as const,rows:[],count,malformed }
  }
  return { ok:true as const,rows,count,malformed }
}
