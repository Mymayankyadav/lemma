import { describe, expect, it } from 'vitest'
import { projectInterestAccount, type InterestProjection } from '../../../../supabase/functions/_shared/money/accruals.ts'
import { fundFactorAlpha, iimaMonthlySource } from '../../../../supabase/functions/_shared/money/risk.ts'
import { buildKiteBasket } from '../../../../supabase/functions/_shared/money/execution.ts'
import { proveCasFolio, type CasFolio } from '../../../../supabase/functions/_shared/money/investment-evidence.ts'
import { addDays } from '../../../../supabase/functions/_shared/money/stats.ts'
import { amfiHistoryUrl, amfiHistoryWindow, parseAmfiHistory } from '../../../../supabase/functions/money-sync/amfi-history.ts'
import { evaluateExperiment, type ExperimentPeriod } from '../../../../supabase/functions/money-sync/experiments.ts'
import { validateIimaPacket, validateReferencePacket } from '../../../../supabase/functions/money-sync/references.ts'
import { normalizeKiteTrade } from '../../../../supabase/functions/money-sync/kite.ts'

describe('dated interest evidence', () => {
  it('sums exact closing-balance tiers across a rate change and separates posted interest', () => {
    const input: InterestProjection = {
      kind:'savings',from:'2026-11-01',through:'2026-11-04',asOf:'2026-11-02',openingMinor:100000,movementsComplete:true,
      movements:[{on:'2026-11-02',amountMinor:50000}],plannedMovements:[{on:'2026-11-04',amountMinor:-50000}],
      terms:[{from:'2026-11-01',until:'2026-11-02',source:'First notice',slabs:[
        {lowerMinor:0,upperMinor:100000,annualRate:.0365},{lowerMinor:100000,annualRate:.073},
      ]},{from:'2026-11-03',source:'Second notice',slabs:[{lowerMinor:0,annualRate:.073}]}],
      posted:[{on:'2026-11-01',amountMinor:95,source:'Credit'}],
    }
    expect(projectInterestAccount(input)).toMatchObject({
      posted:{amountMinor:95,sources:['Credit']},accruedMinor:30,projectedMinor:80,sources:['First notice','Second notice'],
    })
    expect(projectInterestAccount({...input,terms:input.terms.slice(0,1)})).toMatchObject({accruedMinor:30,projectedMinor:null})
    expect(projectInterestAccount({...input,movementsComplete:false})).toMatchObject({accruedMinor:null,projectedMinor:null,grade:'missing'})
  })

  it('uses the cited FD day-count convention through a leap year', () => {
    const terms={kind:'fd' as const,principalMinor:1000000,from:'2024-01-01',asOf:'2024-07-01',through:'2025-01-01',
      annualRate:.05,compoundsPerYear:0,termsSource:'Fixture terms'}
    expect(projectInterestAccount({...terms,dayCount:'actual_actual'}).projectedMinor).toBe(50000)
    expect(projectInterestAccount({...terms,dayCount:'actual_366'}).projectedMinor).toBe(50000)
    expect(projectInterestAccount({...terms,dayCount:'actual_365'}).projectedMinor).toBe(50137)
  })
})

describe('published investment reference evidence', () => {
  it('rejects a CAS direction error even when exact units and NAV independently agree', () => {
    const folio:CasFolio={isin:'INF879O01027',scheme:'Fixture',folio:'one',openingUnits:4,closingUnits:3,navMinor:100,
      valuationMinor:300,transactions:[{on:'2026-01-10',kind:'buy',amountMinor:100,units:-1,navMinor:100}]}
    expect(proveCasFolio(folio).map(proof=>[proof.id,proof.ok])).toEqual([['P6',true],['P7',true],['P8',false]])
    const row=folio.transactions[0]
    expect(proveCasFolio({...folio,transactions:[{...row,kind:'sell'}]}).every(proof=>proof.ok)).toBe(true)
    expect(proveCasFolio({...folio,transactions:[{...row,kind:'sell',on:'2026-02-29'}]}).find(proof=>proof.id==='P6')?.ok).toBe(false)
  })
  it('matches AMFI history only on the requested scheme code and ISIN inside an inclusive 90-day window', () => {
    const selection={from:'2024-01-01',through:'2024-03-30',schemeType:'open',schemes:[{code:'122639',isin:'INF879O01027'}]}
    const window=amfiHistoryWindow(selection,'2026-11-01')!
    expect(amfiHistoryWindow({...selection,through:'2024-03-31'},'2026-11-01')).toBeNull()
    expect(amfiHistoryUrl(window).toString()).toBe(
      'https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx?frmdt=01-Jan-2024&todt=30-Mar-2024&tp=1')
    const header='Scheme Code;Scheme Name;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Net Asset Value;Repurchase Price;Sale Price;Date'
    const exact='122639;Growth plan;INF879O01027;;17.3;;;02-Jan-2024'
    const wrongCode='111111;Other plan;INF879O01027;;1.5;;;02-Jan-2024'
    expect(parseAmfiHistory([header,wrongCode,exact].join('\n'),window)).toMatchObject({ok:true,
      rows:[{scheme_code:'122639',isin:'INF879O01027',price_day:'2024-01-02',nav:'17.3'}],missing:[]})
    expect(parseAmfiHistory([header,exact,exact.replace('17.3','17.4')].join('\n'),window)).toEqual({ok:false,reason:'source_conflict'})
  })

  it('uses an actual factor schema and rejects a missing month or proxy-source substitution', () => {
    const release='2025-12', source=iimaMonthlySource(release)
    const rows=Array.from({length:36},(_,i)=>({
      on:new Date(Date.UTC(2023,i,1)).toISOString().slice(0,10),riskFree:.003,
      market:Math.sin(i*.34)*.05,size:Math.cos(i*.54)*.02,value:Math.sin(i*.16)*.03,momentum:Math.cos(i*.07)*.02,
    }))
    const total=rows.map((row,i)=>({on:row.on,return:row.riskFree+.0005+row.market*1.05+
      row.size*.2+row.value*.05-row.momentum*.3+.00001*Math.sin(i*.9)}))
    expect(validateIimaPacket({provider:'iima',sourceUrl:source,release,rows})).not.toBeNull()
    expect(validateIimaPacket({provider:'iima',sourceUrl:'https://data.example/market.csv',release,rows})).toBeNull()
    expect(fundFactorAlpha(total,{source,release,rows})).toMatchObject({evidence:'strong',observations:36,from:'2023-01-01',through:'2025-12-01'})
    expect(fundFactorAlpha(total,{source,release,rows})?.alpha).toBeCloseTo(.006,3)
    expect(fundFactorAlpha(total.filter((_,i)=>i!==5),{source,release,rows})).toBeNull()
  })

  it('preserves a signed exchange corporate-action packet for read-only review', () => {
    const action={isin:'INE002A01018',kind:'split',exOn:'2026-10-02',ratioAfter:2,ratioBefore:1,reference:'NSE disclosure'}
    expect(validateReferencePacket({provider:'nse',sourceUrl:'https://www.nseindia.com/reports/actions',corporateActions:[action]}))
      .toMatchObject({corporateActions:[action]})
    expect(validateReferencePacket({provider:'amfi',sourceUrl:'https://www.amfiindia.com/report',corporateActions:[action]})).toBeNull()
  })
})

describe('experiment conclusions', () => {
  const base={id:'fixture',version:1,watermark:'wm:test',metric:'category_spend',status:'stopped'} as const
  it('compares alternating assigned weeks and keeps unobserved windows in learning state', () => {
    const days=Array.from({length:56},(_,day)=>({
      on:addDays('2026-09-01',day),value:Math.floor(day/7)%2?100:50,enabled:Math.floor(day/7)%2===0,
    }))
    const trial: ExperimentPeriod={...base,design:'abab',days,coverage:{preWeeks:0,postWeeks:8}}
    expect(evaluateExperiment(trial)).toMatchObject({estimateMinor:-350,lowMinor:-350,highMinor:-350})
    expect(evaluateExperiment({...trial,coverage:{preWeeks:0,postWeeks:7}})).toBeNull()
    expect(evaluateExperiment({...trial,days:days.slice(1)})).toBeNull()
  })

  it('requires eight baseline and four complete comparison weeks for observational evidence', () => {
    const days=Array.from({length:84},(_,day)=>({on:addDays('2026-07-01',day),value:day<56?100:80,enabled:day>=56}))
    const trial: ExperimentPeriod={...base,design:'before_after',days,coverage:{preWeeks:8,postWeeks:4}}
    expect(evaluateExperiment(trial)).toMatchObject({estimateMinor:-560})
    expect(evaluateExperiment({...trial,coverage:{preWeeks:7,postWeeks:4}})).toBeNull()
  })

  it('uses eligible comparison categories and rejects incomplete covariate rows', () => {
    const days = Array.from({length:84}, (_, day) => {
      const control = 50 + Math.floor(day / 7) * 10
      return { on:addDays('2026-07-01',day), value:100 + 2 * control, enabled:day>=56, controls:[control] }
    })
    const trial: ExperimentPeriod={...base,design:'before_after',days,controlIds:['comparison'],coverage:{preWeeks:8,postWeeks:4}}
    const adjusted = evaluateExperiment(trial)
    const unadjusted = evaluateExperiment({...trial,controlIds:[],days:days.map(({controls:_,...day})=>day)})
    expect(adjusted?.basis.join(' ')).toContain('1 comparison category')
    expect(Math.abs(adjusted!.estimateMinor)).toBeLessThan(Math.abs(unadjusted!.estimateMinor))
    expect(evaluateExperiment({...trial,days:[{...days[0],controls:[]},...days.slice(1)]})).toBeNull()
    expect(evaluateExperiment({...trial,metric:'purchase_count'})).toBeNull()
  })
})

it('binds read-only Kite Publisher orders to actual exchange fills without inferring a trade from timing', () => {
  const reference='LM1234567890ABCD'
  const now=Date.parse('2026-11-27T09:00:00Z')
  const basket=buildKiteBasket({publicKey:'Public123',reference,orders:[
    {symbol:'SBIN',exchange:'NSE',side:'BUY',units:3,priceMinor:42065},
  ]})
  expect(JSON.parse(basket.fields.data)).toEqual([{
    variety:'regular',exchange:'NSE',tradingsymbol:'SBIN',transaction_type:'BUY',product:'CNC',order_type:'LIMIT',
    readonly:true,tag:reference,price:420.65,quantity:3,
  }])
  const fill={trade_id:'176201',order_id:'2627001',exchange:'NSE',tradingsymbol:'SBIN',transaction_type:'BUY',
    average_price:420.65,quantity:1,fill_timestamp:'2026-11-27 13:22:39',product:'CNC'}
  const order={order_id:'2627001',tag:reference,exchange:'NSE',tradingsymbol:'SBIN',transaction_type:'BUY',product:'CNC'}
  expect(normalizeKiteTrade(fill,now,order)).toMatchObject({occurredAt:'2026-11-27T07:52:39.000Z',
    basketTag:reference,orderReference:'2627001',amountMinor:-42065,units:1})
  expect(normalizeKiteTrade(fill,now,{...order,order_id:'unrelated-order'})).not.toHaveProperty('basketTag')
  expect(normalizeKiteTrade(fill,now,{...order,tag:'MANUAL'})).not.toHaveProperty('basketTag')
  expect(normalizeKiteTrade({...fill,fill_timestamp:undefined,exchange_timestamp:fill.fill_timestamp},now,order)).toBeNull()
})
