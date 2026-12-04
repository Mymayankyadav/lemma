import { describe, expect, it } from 'vitest'
import { evaluatePurchase, servePurchase } from '../../../../supabase/functions/_shared/money/decisions'
import { matchObservations } from '../../../../supabase/functions/_shared/money/matching'
import type { MatchObservation } from '../../../../supabase/functions/_shared/money/matching'
import { parseStatementCsv, safeCsvCell } from '../../../../supabase/functions/_shared/money/evidence'
import { allotmentUnits, parseAmfiNav } from '../../../../supabase/functions/_shared/money/investment-evidence'
import { cashForecastScenarios, reserveBounds, simulateCashflow, safeToSpend, simpleCashflow, summarizeCashflow } from '../../../../supabase/functions/_shared/money/forecast'
import type { CashBreakdown, CashflowInput } from '../../../../supabase/functions/_shared/money/forecast'
import { countStockProbability, estimateCountStock, updateCountPosterior } from '../../../../supabase/functions/_shared/money/supplies'
import { estimateLevelStock, type LevelStockInput } from '../../../../supabase/functions/money-engine/stock'
import { crps, moneyReleaseGate } from '../../../../supabase/functions/_shared/money/evaluation'
import type { MoneyHarnessMetrics, MoneyLiveMetrics } from '../../../../supabase/functions/_shared/money/evaluation'
import { ppfInterest, projectInterestAccount } from '../../../../supabase/functions/_shared/money/accruals'
import { feeCompounding, xirr } from '../../../../supabase/functions/_shared/money/performance'
import { disposeFifo, harvestEquityGain, monthlyContributionToBand, rankTaxLossCandidates } from '../../../../supabase/functions/_shared/money/rebalance'
import type { FifoLot } from '../../../../supabase/functions/_shared/money/rebalance'
import { addDays, moneyAdd, moneyRound } from '../../../../supabase/functions/_shared/money/stats'
import { guardHandoff, parseUpiQr, reconcileUpi, upiIntent } from '../../../../supabase/functions/_shared/money/execution'
import type { HandoffGuard, TrustedPayee } from '../../../../supabase/functions/_shared/money/execution'

const forecastInput: CashflowInput = {
  owner:'fixture',watermark:'fixture-1',policyVersion:'1',startOn:'2026-11-29',days:7,paths:30,
  startingMinor:2_000_000,reserveMinor:1_000_000,countExpectedIncome:true,
  essentials:[{id:'food',rate:1.5,amount:{meanMinor:25_000}}],
  events:[{id:'rent',kind:'bill',on:'2026-12-01',amountMinor:250_000,confirmed:true},
    {id:'income',kind:'income',on:'2026-12-02',amountMinor:3_000_000,horizonAnchor:true,
      offsets:[{value:0,weight:.9},{value:1,weight:.1}]}],
}

describe('Money engine evidence and decisions', () => {
  it('filters a coarse stock report using a repeatable, bounded stock history', () => {
    const stock: LevelStockInput = { id:'rice',on:'2026-11-28',version:2,sourceId:'report',expiresOn:null,dailyRate:.2,lowAt:4,
      events:[{id:'measure',on:'2026-11-28',kind:'count',quantity:4}, {id:'report',on:'2026-11-28',kind:'low',quantity:0}] }
    const low = estimateLevelStock(stock)
    const enough = estimateLevelStock({...stock,events:[stock.events[0],{...stock.events[1],kind:'enough'}]})
    expect(low).toEqual(estimateLevelStock(stock))
    expect(low!.quantity).toBeLessThan(enough!.quantity)
    expect(low!.low).toBeLessThanOrEqual(low!.quantity)
    expect(low!.quantity).toBeLessThanOrEqual(low!.high)
    expect(estimateLevelStock({...stock,dailyRate:0})).toBeNull()
    expect(estimateLevelStock({...stock,sourceId:'superseded'})).toBeNull()
    expect(estimateLevelStock({...stock,events:[stock.events[1]]})).toBeNull()
  })

  it('uses half-even integer money and refuses overflow', () => {
    expect([.5,1.5,2.5,-1.5,-2.5].map(moneyRound)).toEqual([0,2,2,-2,-2])
    expect(() => moneyAdd(Number.MAX_SAFE_INTEGER,1)).toThrow(RangeError)
  })

  it('proves statement totals and points to the broken running-balance row', () => {
    const csv = [
      'Account Number,xxxx2142','Period,01/11/2026 to 30/11/2026','Opening balance,24910.55','Closing balance,21480.00',
      'Date,Narration,Withdrawals,Deposits,Balance','02/11/2026,Salary,,68416.00,93326.55',
      '22/11/2026,Groceries,71846.55,,21480.00',
    ].join('\n')
    expect(parseStatementCsv(csv).valid).toBe(true)
    const broken = parseStatementCsv(csv.replace('93326.55','93326.54'))
    expect(broken.valid).toBe(false)
    expect(broken.proofs.find(proof=>proof.id==='P1')).toMatchObject({ok:false,row:6,expected:9332655,observed:9332654})
    expect(safeCsvCell('  =1+1')).toBe("'  =1+1")
  })

  it('keeps equal posted purchases distinct and leaves ambiguous unmatched evidence for review',()=>{
    const base: Omit<MatchObservation,'id'|'source'> = {
      direction:'debit',amountMinor:34_000,on:'2026-11-28',merchant:'Pharmacy',accountId:'a',
    }
    const statement: MatchObservation[] = [
      {...base,id:'s1',source:'statement',reference:'123456789012'},
      {...base,id:'s2',source:'statement',reference:'123456789013'},
    ]
    const sms: MatchObservation[] = [
      {...base,id:'alert-1',source:'sms',reference:'123456789012',rawHash:'fixture-one'},
      {...base,id:'alert-2',source:'sms',reference:'123456789013',rawHash:'fixture-two'},
      {...base,id:'alert-3',source:'sms',reference:'123456789013',rawHash:'fixture-two'},
      {...base,id:'alert-4',source:'notification'},
    ]
    const result=matchObservations(sms,statement)
    expect(result.links.map(link=>[link.incomingId,link.existingId])).toEqual([['alert-1','s1'],['alert-2','s2']])
    expect(result.duplicates).toEqual([{observationId:'alert-3',duplicateOf:'alert-2'}])
    expect(result.review.map(row=>row.incomingId)).toEqual(['alert-4','alert-4'])
  })

  it('replays path slices exactly and guards the conservative lower quantile',()=>{
    const full=simulateCashflow(forecastInput)
    expect([
      ...simulateCashflow(forecastInput,{}, {offset:0,count:9}),
      ...simulateCashflow(forecastInput,{}, {offset:9,count:21}),
    ]).toEqual(full)
    const shock=simulateCashflow(forecastInput,{shock:{on:'2026-11-29',amountMinor:100_000}})
    expect(shock.every((row,i)=>row.minimumMinor<=full[i].minimumMinor)).toBe(true)
    const certainty=Array.from({length:20},(_,i)=>10_000*i)
    expect(safeToSpend(certainty,0,.95)).toBe(0)
    expect(safeToSpend(certainty,0,.90)).toBe(10_000)
    expect(simpleCashflow(forecastInput).minimumMinor).toBeLessThan(forecastInput.startingMinor)
    expect(crps([0,10],4)).toBe(2.5)
  })

  it('keeps higher certainty allowances at or below lower ones after calibration', () => {
    const minima = Array.from({ length: 200 }, (_, i) => forecastInput.reserveMinor + 100 * (i + 1))
    const paths = minima.map(minimumMinor => ({
      minimumMinor, minimumDay: 0, horizonDay: forecastInput.days - 1,
      cashMinor: Array<number>(forecastInput.days).fill(minimumMinor),
    }))

    const loosened = summarizeCashflow(forecastInput, paths, .20)
    expect(loosened.safeToSpend).toEqual({ '0.90': 2000, '0.95': 2000, '0.99': 200 })
    expect(loosened.calibratedBound).toEqual({ appliedAlpha: .10, minimumMinor: forecastInput.reserveMinor + 2000 })
    expect(safeToSpend(minima, forecastInput.reserveMinor, .95, .20)).toBe(loosened.safeToSpend['0.95'])

    const tightened = summarizeCashflow(forecastInput, paths, .005)
    expect(tightened.safeToSpend).toEqual({ '0.90': 2000, '0.95': 100, '0.99': 100 })
    expect(tightened.calibratedBound).toEqual({ appliedAlpha: .005, minimumMinor: forecastInput.reserveMinor + 100 })
    for (const bound of reserveBounds(forecastInput, paths, tightened.calibratedBound.appliedAlpha)) {
      expect(bound.minimumMinor - forecastInput.reserveMinor).toBe(tightened.safeToSpend[`0.${bound.certainty}` as const])
    }
  })

  it('reconciles the deterministic intraday low and keeps later income out of its breakdown', () => {
    const input: CashflowInput = { ...forecastInput, startingMinor: 100_000, reserveMinor: 25_000,
      nominalHorizonDays: 2, essentials: [], gaps: [{ id: 'a', days: 1, alertsMatched: 0, statementRows: 0,
        dailyOutflowRate: 0, meanOutflowMinor: 0, historicalGapP90Minor: 4_300 }], events: [
        { id: 'rent', kind: 'bill', on: forecastInput.startOn, amountMinor: 45_000, upperAmountMinor: 50_000 },
        { id: 'salary', kind: 'income', on: forecastInput.startOn, amountMinor: 40_000 },
      ] }
    const recorded: CashBreakdown[] = []
    const path = simpleCashflow(input, {}, value => recorded.push(value))
    expect(path.cashMinor[0]).toBe(85_700)
    expect(path.minimumMinor).toBe(45_700)
    expect(recorded).toEqual([{ startOn: input.startOn, minimumOn: input.startOn, minimumMinor: path.minimumMinor,
      startingMinor: 100_000, scheduledMinor: 50_000, incomeMinor: 0, uncoveredMinor: 4_300, essentialsMinor: 0 }])
    const scenarios = cashForecastScenarios(input, path, '2026-11-30')
    expect(scenarios.expected[1]).toEqual({ p50: 85_700 })
    expect(scenarios.delayed[1]).toEqual({ p50: 45_700 })
  })

  it('carries learned Friday and Monday offsets across the weekend', () => {
    const event = { id: 'salary', kind: 'income' as const, on: '2026-11-27', amountMinor: 6000,
      offsets: [{ value: 1, weight: 1 }], offsetUnit: 'business_days' as const }
    const input: CashflowInput = { ...forecastInput, startOn: '2026-11-27', paths: 1,
      startingMinor: 10000, reserveMinor: 0, essentials: [], events: [event] }
    const [shifted] = simulateCashflow(input)
    expect(shifted.cashMinor.slice(0, 4)).toEqual([10000, 10000, 10000, 16000])

    const [legacy] = simulateCashflow({ ...input, events: [{ ...event, offsetUnit: undefined }] })
    expect(legacy.cashMinor.slice(0, 4)).toEqual([10000, 16000, 16000, 16000])

    const [earlier] = simulateCashflow({ ...input, events: [{ ...event, on: '2026-11-30', offsets: [{ value: -1, weight: 1 }] }] })
    expect(earlier.cashMinor[0]).toBe(16000)
  })

  it('samples an inferred bill and skips expected income while keeping confirmed income fixed', () => {
    const input: CashflowInput = { ...forecastInput, startOn: '2026-11-27', paths: 12,
      startingMinor: 100000, reserveMinor: 0, essentials: [], events: [
        { id: 'bill', kind: 'bill', on: '2026-11-27', amountMinor: 4000, upperAmountMinor: 6500,
          amountModel: { mean: Math.log(4000), weight: 4, shape: 4, scale: .5 } },
        { id: 'expected', kind: 'income', on: '2026-11-28', amountMinor: 50000, skipProbability: 1 },
        { id: 'confirmed', kind: 'income', on: '2026-11-29', amountMinor: 125, skipProbability: 1, confirmed: true },
      ],
    }
    const paths = simulateCashflow(input)
    expect(new Set(paths.map(path => path.cashMinor[0])).size).toBeGreaterThan(1)
    expect(paths.every(path => path.cashMinor[1] === path.cashMinor[0])).toBe(true)
    expect(paths.every(path => path.cashMinor[2] - path.cashMinor[1] === 125)).toBe(true)
    expect(simpleCashflow(input).cashMinor.slice(0, 2)).toEqual([93500, 143500])
  })

  it('derives the pens answer from its negative binomial posterior',()=>{
    const { posterior }=updateCountPosterior({shape:1,rate:10},10,0,6,40)
    const stock={units:6,...posterior,elapsedDays:16}
    const three=countStockProbability(stock,3)
    expect(three).toBeCloseTo(.8964058341748344,12)
    expect(countStockProbability(stock,4)).toBeCloseTo(.7719754248824959,12)
    expect(estimateCountStock(stock,3)).toMatchObject({usualUnits:4,medianUnits:5,expectedConsumed:1.6})
    expect(evaluatePurchase({amountMinor:45000,safeToSpendMinor:334000,duplicate:{minimum:3,probability:three}}))
      .toMatchObject({verdict:'wait',waitDays:3,unless:{family:'supply_count'}})
    const unsafe=servePurchase({baseline:{amountMinor:45000,safeToSpendMinor:0},advanced:{amountMinor:45000,safeToSpendMinor:900000},
      preferAdvanced:true,releaseOpen:true})
    expect(unsafe).toMatchObject({engine:'simple',hardViolations:1,served:{verdict:'skip'}})
  })

  it('allows feasible weekly calibration without opening the promotion gate without live evidence',()=>{
    const harness:MoneyHarnessMetrics={
      matchingPrecision:1,matchingRecall:1,duplicateRate:0,seriesPrecision:.95,nextDateCoverage:.8,forecastSkillShare:.7,
      forecastCoverage:.9,reserveBreachRate:.05,timingRobust:true,supplyCoverage:.8,transportReliabilitySlope:1,
      latencyP95Ms:100,hardViolations:0,
    }
    const safeOrigins=Array.from({length:26},(_,index)=>({on:addDays('2026-01-05',index*7),missed:index===12}))
    const live:MoneyLiveMetrics={autoLinks:220,reversedLinks:0,seriesConfirmed:12,seriesSuggested:12,forecastOrigins:26,
      forecastSkillShare:.7,forecastCoverage:.9,safeOrigins,transportTrips:13,transportReliabilitySlope:1,
      latencyP95Ms:100,shadowWeeks:26,hardViolations:0}
    expect(moneyReleaseGate(harness,live).open).toBe(true)
    expect(moneyReleaseGate(harness,null).open).toBe(false)
    expect(moneyReleaseGate(harness,{...live,safeOrigins:safeOrigins.map((row,i)=>({...row,missed:row.missed||i===13}))}).open).toBe(false)
  })
})

describe('Money engine investment arithmetic',()=>{
  it('reproduces PPF, allotment, TER and new-money examples',()=>{
    for(const [day,interestMinor] of [['04',1_689_800],['06',1_675_600]] as const) {
      const movements=Array.from({length:12},(_,i)=>({
        on:`${i<9?2026:2027}-${String((i+3)%12+1).padStart(2,'0')}-${day}`,amountMinor:200000,
      }))
      expect(ppfInterest({openingMinor:22_500_000,from:'2026-04-01',until:'2027-03-31',movements,
        rates:[{from:'2026-04-01',annualRate:.071,source:'fixture'}]}).interestMinor).toBe(interestMinor)
    }
    expect(allotmentUnits({amountMinor:500_000,stampDutyMinor:25,navMinor:18_244.17})).toBe(27.405)
    expect(feeCompounding(20_873_000,.11,.005,.015,15)).toBe(11_897_230)
    expect(monthlyContributionToBand({classMinor:30_258_000,totalMinor:99_938_000,otherMonthlyMinor:470_000,lowerBand:.4,months:24})).toBe(988139)
    expect(xirr([{on:'2025-01-01',amountMinor:-100_000},{on:'2026-01-01',amountMinor:110_000}])).toBeCloseTo(.10,10)
  })

  it('keeps credited, accrued and projected interest distinct',()=>{
    const raw={kind:'fd' as const,principalMinor:10000000,from:'2026-01-01',through:'2027-01-01',
      asOf:'2026-07-02',annualRate:.08,termsSource:'Synthetic deposit advice',
      posted:[{on:'2026-03-31',amountMinor:1000,source:'Synthetic bank credit'}]}
    const output=projectInterestAccount(raw)
    expect(output.posted).toEqual({amountMinor:1000,sources:['Synthetic bank credit']})
    expect(output.projectedMinor).toBe(824322)
    expect(output.accruedMinor).toBeGreaterThan(output.posted!.amountMinor)
    expect(output.accruedMinor).toBeLessThan(output.projectedMinor!)
    expect(projectInterestAccount({...raw,termsSource:''})).toMatchObject({accruedMinor:null,projectedMinor:null,grade:'missing'})
    const contribution=projectInterestAccount({
      kind:'epf',from:'2026-04-01',through:'2026-05-31',asOf:'2026-04-30',rates:[{from:'2026-04-01',annualRate:.0825,source:'Fixture'}],
      balances:[{month:'2026-04',employeeMinor:100000,employerEpfMinor:100000,epsMinor:50000}],
    })
    expect(contribution).toMatchObject({accruedMinor:1375,projectedMinor:null,grade:'estimated'})
  })

  it('uses FIFO per account and keeps harvest legs as estimated plans',()=>{
    const lots: FifoLot[]=[
      {id:'earlier-other',account:'other',instrument:'index',acquiredOn:'2022-01-01',units:40,costMinor:30_000,taxClass:'equity_stt'},
      {id:'earliest',account:'this',instrument:'index',acquiredOn:'2022-04-01',units:770,costMinor:7_315_000,taxClass:'equity_stt'},
      {id:'new',account:'this',instrument:'index',acquiredOn:'2026-12-01',units:40,costMinor:760_000,taxClass:'equity_stt'},
    ]
    const sale=disposeFifo(lots,{account:'this',instrument:'index',units:780,priceMinorPerUnit:20100,saleOn:'2027-03-05'})
    expect(sale?.sold.map(row=>[row.lotId,row.units,row.term])).toEqual([['earliest',770,'long'],['new',10,'short']])
    expect(harvestEquityGain(lots,{account:'this',instrument:'index',saleOn:'2027-03-05',priceMinorPerUnit:20100,roomMinor:8_200_000,
      sellChargeRate:.000015,rebuyChargeRate:.00005,exchangeTraded:true}))
      .toMatchObject({quantity:770,gainMinor:8_162_000,costMinor:1006,rebuyOn:'2027-03-08',estimatesOnly:true})
  })

  it('counts gains from the same FIFO sale before estimating a loss harvest offset', () => {
    const input = { account: 'folio', instrument: 'index', units: 2, priceMinorPerUnit: 10000, saleOn: '2027-03-05' }
    const lots: FifoLot[] = [
      { id: 'loss', account: 'folio', instrument: 'index', acquiredOn: '2026-06-01', units: 1,
        costMinor: 16000, taxClass: 'equity_stt' },
      { id: 'gain', account: 'folio', instrument: 'index', acquiredOn: '2026-10-01', units: 1,
        costMinor: 6000, taxClass: 'equity_stt' },
    ]
    const sale = disposeFifo(lots, input)!
    expect(sale.estimatedGainMinor).toBe(-2000)
    expect(rankTaxLossCandidates([sale], { shortMinor: 10000, longMinor: 6000 })[0])
      .toMatchObject({ shortLossMinor: 2000, longLossMinor: 0, offsetsMinor: 2000 })

    const longLoss = disposeFifo([{ ...lots[0], acquiredOn: '2022-06-01' }, lots[1]], input)!
    expect(rankTaxLossCandidates([longLoss], { shortMinor: 10000, longMinor: 0 })[0])
      .toMatchObject({ shortLossMinor: 0, longLossMinor: 6000, offsetsMinor: 0 })
  })

  it('accepts the specifically documented AMFI header variants and rejects drift',()=>{
    const old='Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date'
    const row='123654;INF123456AB1;-;Synthetic Equity;33.11;27-Nov-2026'
    expect(parseAmfiNav(old+'\n'+row)).toMatchObject({ok:true,count:1})
    const now=old.replace('Scheme Name;','Scheme Name;Plan;Option;')
    expect(parseAmfiNav(now+'\n'+row.replace('Synthetic Equity;','Synthetic Equity;Direct Plan;Growth;'))).toMatchObject({ok:true,count:1})
    expect(parseAmfiNav(old+'\n'+row,10)).toMatchObject({ok:false,reason:'source_drift'})
  })
})

describe('Money handoff guards',()=>{
  it('keeps unsupported payees and chat away from an otherwise feasible handoff',()=>{
    const guards:HandoffGuard={enabled:true,channel:'app',decisionId:'D-1',decisionWatermark:'wm:1',currentWatermark:'wm:1',
      validUntil:'2026-11-28T12:00:00Z',now:'2026-11-28T11:00:00Z',amountMinor:3_000_00,safeToSpendMinor:334000,
      hardRulesPass:true,kind:'upi',payeeId:'ravi',allowedPayeeIds:new Set(['ravi'])}
    expect(guardHandoff(guards).status).toBe('allowed')
    expect(guardHandoff({...guards,channel:'chat'}).status).toBe('unavailable')
    expect(guardHandoff({...guards,currentWatermark:'wm:2'}).status).toBe('stale')
    expect(guardHandoff({...guards,payeeId:'unknown'}).status).toBe('payee')
    expect(guardHandoff({...guards,spendingAlreadyMinor:2_400_000}).status).toBe('app_lock')
    expect(parseUpiQr('upi://pay?pa=ravi%40bank&pa=other%40bank')).toBeNull()
  })

  it('encodes one payee and reconciles only independent matching evidence',()=>{
    const payee:TrustedPayee={id:'ravi',vpa:'ravi@bank',label:'Ravi & K',origin:'saved'}
    const handoff=upiIntent({payee,amountMinor:300001,note:'Support & help',executionId:'exec-123456'})
    const url=new URL(handoff.url)
    expect(url.searchParams.get('am')).toBe('3000.01')
    expect(url.searchParams.get('pn')).toBe('Ravi & K')
    expect(url.searchParams.getAll('pa')).toEqual(['ravi@bank'])
    const expected={amountMinor:300001,payee,reference:handoff.reference,handedOffAt:'2026-11-28T11:00:00Z'}
    const row={id:'notice',at:'2026-11-28T11:03:00Z',direction:'debit' as const,amountMinor:expected.amountMinor,payeeId:payee.id}
    expect(reconcileUpi({expected,observations:[{...row,grade:'reported'}],now:'2026-11-28T11:20:00Z'}))
      .toMatchObject({status:'handed_off',reviewDue:true})
    expect(reconcileUpi({expected,observations:[{...row,grade:'confirmed',reference:handoff.reference}],now:'2026-11-28T11:20:00Z'}))
      .toMatchObject({status:'reconciled',observationId:row.id})
  })
})
