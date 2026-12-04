import { strict as assert } from 'node:assert'
import { writeFile } from 'node:fs/promises'
import { ppfInterest } from '../../supabase/functions/_shared/money/accruals.ts'
import { parseStatementCsv } from '../../supabase/functions/_shared/money/evidence.ts'
import { summarizeCashflow, simulateCashflow } from '../../supabase/functions/_shared/money/forecast.ts'
import type { CashflowInput } from '../../supabase/functions/_shared/money/forecast.ts'
import { allotmentUnits } from '../../supabase/functions/_shared/money/investment-evidence.ts'
import { evaluateTransport } from '../../supabase/functions/_shared/money/options.ts'
import type { TransportLeg } from '../../supabase/functions/_shared/money/options.ts'
import { feeCompounding } from '../../supabase/functions/_shared/money/performance.ts'
import { harvestEquityGain, monthlyContributionToBand } from '../../supabase/functions/_shared/money/rebalance.ts'
import { comparePacks, countStockProbability } from '../../supabase/functions/_shared/money/supplies.ts'
import { gamma, stream } from '../../supabase/functions/_shared/money/stats.ts'

const close = (actual: number, wanted: number, tolerance: number, label: string) =>
  assert.ok(Math.abs(actual-wanted)<=tolerance,`${label}: ${actual}, expected ${wanted} ± ${tolerance}`)

// The attachment specifies the income probabilities and approximate mean essentials.
// This synthetic fixture supplies missing distribution parameters and intraday ordering.
const persona: CashflowInput = {
  owner:'demo', watermark:'2026-11-28', policyVersion:'fixture-gamma-1', startOn:'2026-11-28', days:9,
  paths:200000, stratifyAnchor:true, startingMinor:2148000+115000+78000-621000, reserveMinor:1000000, countExpectedIncome:true,
  essentials:[{id:'essentials',rate:5.6,amount:{meanMinor:8050,gammaShape:.61}}],
  events:[
    {id:'power',on:'2026-11-30',kind:'bill',amountMinor:124000,confirmed:true},
    {id:'salary',on:'2026-12-01',kind:'income',amountMinor:6200000,horizonAnchor:true,order:-1,
      offsets:[.9,.07,.02,.006,.004].map((weight,value)=>({weight,value}))},
    {id:'rent',on:'2026-12-03',kind:'bill',amountMinor:1400000,confirmed:true},
    {id:'mobile',on:'2026-12-02',kind:'bill',amountMinor:34900,confirmed:true},
  ],
}
assert.equal(persona.startingMinor,1720000)
assert.equal(30258000+67820000+1860000,99938000)
const forecast = summarizeCashflow(persona,simulateCashflow(persona))
close(forecast.minima.q01,75400,6000,'99% lower bound')
close(forecast.minima.q05,1334000,6000,'95% lower bound')
close(forecast.minima.q10,1375400,6000,'90% lower bound')
assert.equal(forecast.safeToSpend['0.99'],0)
const stock={units:6,shape:5,rate:50,elapsedDays:16}
const pens=[countStockProbability(stock,3),countStockProbability(stock,4)]
close(pens[0],.8964058341748344,1e-12,'Pens at least 3')
close(pens[1],.7719754248824959,1e-12,'Pens at least 4')
const train: TransportLeg[]=[{type:'walk',mean:10,sd:1.5},{type:'wait',headway:8},
  {type:'ride',mean:27,sd:2.5,delayProbability:.052,delayMean:11},{type:'walk',mean:7,sd:1.5}]
const cab: TransportLeg[]=[{type:'pickup',median:6,logSd:.25},{type:'drive',median:34.7,logSd:.15}]
const travel=evaluateTransport([
  {id:'train',departureMinute:545,fareMinor:6000,legs:train},
  {id:'early',departureMinute:530,fareMinor:6000,legs:train},
  {id:'cab',departureMinute:545,fareMinor:32000,legs:cab},
],{deadline:'hard',deadlineMinute:600,seed:'fixture-travel-1',paths:50000})
const late=travel.evaluated.map(row=>row.probabilityLate)
for(const [index,target] of [.069,.008,.013].entries()) close(late[index],target,.005,'Travel lateness')
const random=stream('fixture-tomatoes')
const packs=comparePacks(Array.from({length:40000},()=>gamma(6/.6**2,.25*.6**2,random)),[
  {quantity:1,priceMinor:4000},{quantity:3,priceMinor:10000},
])
close(packs[0].expectedUsed,.99,.02,'One kg tomato pack')
close(packs[1].expectedUsed,1.50,.02,'Three kg tomato pack')
close(packs[1].expectedWaste,1.50,.02,'Three kg tomato waste')
const ppf=['04','06'].map(day=>ppfInterest({
  openingMinor:22500000,from:'2026-04-01',until:'2027-03-31',
  movements:Array.from({length:12},(_,i)=>({on:`${i<9?2026:2027}-${String((i+3)%12+1).padStart(2,'0')}-${day}`,amountMinor:200000})),
  rates:[{from:'2026-04-01',annualRate:.071,source:'synthetic planning rate'}],
}).interestMinor)
assert.deepEqual(ppf,[1689800,1675600])
const units=allotmentUnits({amountMinor:500000,stampDutyMinor:25,navMinor:18244.17})
assert.equal(units,27.405)
const cost=feeCompounding(20873000,.11,.005,.015,15)
close(cost,11897230,5000,'Direct plan cost gap')
const monthly=monthlyContributionToBand({classMinor:30258000,totalMinor:99938000,otherMonthlyMinor:470000,lowerBand:.4,months:24})
close(monthly!,988200,1000,'Cashflow rebalance')
const harvest=harvestEquityGain([{id:'oldest',account:'demo_folio',instrument:'demo_index',acquiredOn:'2022-04-08',units:770,
  costMinor:770*9500,taxClass:'equity_stt'}],{account:'demo_folio',instrument:'demo_index',saleOn:'2027-03-01',
  priceMinorPerUnit:20100,roomMinor:8200000,sellChargeRate:.000015,rebuyChargeRate:.00005})
assert.equal(harvest?.quantity,770)
close(harvest?.gainMinor??0,8160000,10000,'LTCG harvest gain')
close(harvest?.costMinor??0,1000,100,'LTCG harvest costs')
const csv=parseStatementCsv([
  'Account Number,XXXX2142','Period,01/11/2026 to 30/11/2026','Opening balance,24910.55','Closing balance,21480.00',
  'Date,Narration,Withdrawals,Deposits,Balance','02/11/2026,Salary,,68416.00,93326.55','22/11/2026,Groceries,71846.55,,21480.00',
].join('\n'))
assert.ok(csv.valid)
assert.equal(csv.statement?.closingMinor,2148000)
const result={minima:forecast.minima,safeToSpend:forecast.safeToSpend,pens,late,ppf,units,cost,monthly,
  harvest:{quantity:harvest!.quantity,gainMinor:harvest!.gainMinor,costMinor:harvest!.costMinor},
  tomatoPacks:packs.map(row=>({quantity:row.quantity,expectedUsed:row.expectedUsed,expectedWaste:row.expectedWaste})),
  statementClosingMinor:csv.statement!.closingMinor}
if(process.argv.includes('--write-fan')) {
  await writeFile(new URL('./golden/fan.json',import.meta.url),JSON.stringify({
    basis:'Synthetic fixture specified in golden.ts',seed:forecast.seed,paths:forecast.sampleCount,startOn:persona.startOn,
    points:forecast.daily.slice(0,7),
  },null,2)+'\n')
}
process.stdout.write(JSON.stringify(result,null,2)+'\n')
