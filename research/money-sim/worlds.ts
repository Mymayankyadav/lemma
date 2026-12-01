import { fitEssentialSpend, simpleCashflow, simulateCashflow, safeToSpend, realisedMinimum, adaptedRisk } from '../../supabase/functions/_shared/money/forecast.ts'
import type { CashEvent, CashflowInput } from '../../supabase/functions/_shared/money/forecast.ts'
import { servePurchase } from '../../supabase/functions/_shared/money/decisions.ts'
import { crps } from '../../supabase/functions/_shared/money/evaluation.ts'
import { matchObservations } from '../../supabase/functions/_shared/money/matching.ts'
import type { MatchObservation } from '../../supabase/functions/_shared/money/matching.ts'
import { detectRecurringSeries } from '../../supabase/functions/_shared/money/series.ts'
import { estimateCountStock } from '../../supabase/functions/_shared/money/supplies.ts'
import { evaluateTransport } from '../../supabase/functions/_shared/money/options.ts'
import type { TransportLeg } from '../../supabase/functions/_shared/money/options.ts'
import { addBusinessDays, addDays, average, gamma, moneyRound, poisson, quantile, stream, sum } from '../../supabase/functions/_shared/money/stats.ts'
import type { MoneyHarnessMetrics } from '../../supabase/functions/_shared/money/evaluation.ts'

export type Stage = 'development' | 'validation' | 'release'
export const seeds: Record<Stage, readonly number[]> = {
  development: Array.from({length:8},(_,i)=>1000+i),
  validation: Array.from({length:12},(_,i)=>2000+i),
  release: Array.from({length:10},(_,i)=>3000+i),
}

const profiles = [
  { kind:'salaried_student', earningMinor:6_200_000, reserveMinor:1_000_000, hit:.97, intensity:2.4, typical:19_000, alertDrop:.05, cashShare:.14 },
  { kind:'irregular_earner', earningMinor:2_600_000, reserveMinor:900_000, hit:.37, intensity:2.5, typical:18_000, alertDrop:.18, cashShare:.20 },
  { kind:'family_transfers', earningMinor:3_800_000, reserveMinor:800_000, hit:.91, intensity:2.3, typical:18_000, alertDrop:.30, cashShare:.60 },
  { kind:'shock_prone', earningMinor:5_400_000, reserveMinor:1_200_000, hit:.93, intensity:3.2, typical:20_000, alertDrop:.20, cashShare:.10 },
  { kind:'investor', earningMinor:7_000_000, reserveMinor:1_800_000, hit:.97, intensity:2.4, typical:31_000, alertDrop:.11, cashShare:.07 },
] as const
type Profile = typeof profiles[number]
const alpha=.05

type Result = {
  origins:number; advanceWins:number; covered:number; daily:number; timingRobust:boolean;
  advancedBreaches:number; simpleBreaches:number; advancedDeployedMinor:number; simpleDeployedMinor:number; observedMatchCount:number; exactMatches:number;
  matchedCount:number; incorrectMatches:number; unresolvedDuplicates:number; duplicateCount:number;
  seriesSuggested:number; goodSeries:number; coveredDates:number; seriesDates:number;
  supplyIntervals:number; coveredSupply:number; servedHardViolations:number; transport:{p:number;event:boolean}[]; latency:number[];
}

function household(profile: Profile, seed: number, origins: number): Result {
  const result: Result = {
    origins:0,advanceWins:0,covered:0,daily:0,timingRobust:true,advancedBreaches:0,simpleBreaches:0,
    advancedDeployedMinor:0,simpleDeployedMinor:0,observedMatchCount:0,exactMatches:0,matchedCount:0,incorrectMatches:0,
    unresolvedDuplicates:0,duplicateCount:0,seriesSuggested:0,goodSeries:0,coveredDates:0,seriesDates:0,
    supplyIntervals:0,coveredSupply:0,servedHardViolations:0,transport:[],latency:[],
  }
  const rng=stream(profile.kind,seed)
  const starting='2025-01-01'
  const history:{on:string;amountsMinor:number[]}[] = []
  const recurring = []
  let levelAlpha=alpha
  const goalPaths = 320
  const generateSpends = (day: number) => {
    const seasonal = (day % 7 === 5 || day % 7 === 6 ? 1.32 : .9) * (day>260&&day<300 ? 1.33 : 1)
    const count = poisson(profile.intensity*seasonal,rng)
    return Array.from({length:count},()=>moneyRound(gamma(1.6,profile.typical/1.6,rng)))
  }
  for (let week=0;week<origins;week++) {
    const offset=week*7
    const on=addDays(starting,offset)
    const incomeOn=week%4===0 || profile.kind==='irregular_earner' && rng()<.6
    const salary:CashEvent={
      id:'earn',on:addDays(on,4),kind:'income',amountMinor:profile.earningMinor,
      horizonAnchor:profile.kind!=='irregular_earner',
      offsets:[{value:0,weight:.90},{value:1,weight:.07},{value:2,weight:.02},{value:4,weight:.01}],
      skipProbability:1-profile.hit,
    }
    const events:CashEvent[]=[{id:'essentials-due',on:addDays(on,2),kind:'bill',amountMinor:120_000,confirmed:true}]
    if(week%4===0) events.push({id:'rent',on:addDays(on,6),kind:'bill',amountMinor:1_200_000,confirmed:true})
    if(profile.kind==='investor'&&week%4===0) events.push({id:'sip',on:addDays(on,9),kind:'sip',amountMinor:500_000,confirmed:true})
    if(incomeOn) events.push(salary)
    let startingMinor = profile.reserveMinor + 900_000 + moneyRound(rng()*1_500_000)
    if(profile.kind==='irregular_earner'&&week%13<6) startingMinor-=750_000
    const input:CashflowInput={
      owner:profile.kind,watermark:`${seed}:${week}`,policyVersion:'money-harness-1',startOn:on,days:14,startingMinor,
      reserveMinor:profile.reserveMinor,countExpectedIncome:true,essentials:[fitEssentialSpend('essential',history,{
        rate:profile.intensity,meanMinor:profile.typical,
      })],events,paths:goalPaths,
    }
    const started=performance.now()
    const baseline=simpleCashflow(input)
    const advanced=simulateCashflow(input)
    result.latency.push(performance.now()-started)
    const safeA=safeToSpend(advanced.map(row=>row.minimumMinor),profile.reserveMinor,.95,levelAlpha) ?? 0
    const safeB=Math.max(0,baseline.minimumMinor-profile.reserveMinor)
    const actualEvents=[...events].filter(event=>event.kind!=='income')
    if(incomeOn && rng() < profile.hit && !(profile.kind==='irregular_earner' && week%13<6)) {
      const u=rng()
      const late=u<.84?0:u<.93?1:u<.98?2:4
      actualEvents.push({...salary,on:addDays(salary.on,late),amountMinor:profile.kind==='irregular_earner'?
        moneyRound(profile.earningMinor*(.35+2.5*rng()**2)):profile.earningMinor})
    }
    let cash=startingMinor
    const truthfulSpends=Array.from({length:14},(_,day)=>generateSpends(offset+day))
    const actual=truthfulSpends.map((spend,day)=>{
      for(const event of actualEvents.filter(event=>event.on===addDays(on,day))) cash+=event.kind==='income'?event.amountMinor:-event.amountMinor
      cash-=sum(spend)
      if (profile.kind==='shock_prone'&&week%13===9&&day===4) cash-=2_500_000
      if (profile.kind==='investor'&&week%13===8&&day===2) cash-=650_000
      return cash
    })
    const paid=actualEvents.find(event=>event.kind==='income'&&profile.kind!=='irregular_earner')
    const horizon=paid? Math.min(13,Math.round((Date.parse(paid.on)-Date.parse(on))/86400000)+2):13
    const observedMinimum=Math.min(startingMinor,...actual.slice(0,horizon+1))
    const earlierBound=quantile(advanced.map(row=>row.minimumMinor),levelAlpha)!
    levelAlpha=adaptedRisk(levelAlpha,alpha,observedMinimum<earlierBound)
    result.origins++
    result.advancedBreaches+=Number(observedMinimum-safeA<profile.reserveMinor)
    result.simpleBreaches+=Number(observedMinimum-safeB<profile.reserveMinor)
    result.advancedDeployedMinor+=safeA
    result.simpleDeployedMinor+=safeB
    const offerMinor=1+moneyRound(rng()*300_000)
    const blocked=rng()<.1
    const guard=servePurchase({baseline:{amountMinor:offerMinor,safeToSpendMinor:safeB,blocked},
      advanced:{amountMinor:offerMinor,safeToSpendMinor:safeA,blocked},preferAdvanced:true,releaseOpen:true})
    if((guard.served.verdict==='buy'||guard.served.verdict==='replacement')&&(offerMinor>safeB||blocked)) result.servedHardViolations++
    const drawnFraction=rng()
    const spent=actual.map((_,day)=>day===0?moneyRound(safeA*drawnFraction):day===horizon?safeA-moneyRound(safeA*drawnFraction):0)
    const withDiscretionary = actual.map((cash,day)=>cash-sum(spent.slice(0,day+1)))
    const realised=realisedMinimum(withDiscretionary,spent)
    if (realised!==Math.min(...actual)) result.timingRobust=false
    if (observedMinimum-safeA>=profile.reserveMinor && withDiscretionary.slice(0,horizon+1).some(cash=>cash<profile.reserveMinor)) {
      result.timingRobust=false
    }
    let advancedScore=0
    let simpleScore=0
    for (let day=0;day<14;day++) {
      const values=advanced.map(row=>row.cashMinor[day])
      advancedScore+=crps(values,actual[day]) ?? 0
      simpleScore+=Math.abs(baseline.cashMinor[day]-actual[day])
      result.covered+=Number(actual[day]>=quantile(values,.05)!&&actual[day]<=quantile(values,.95)!)
      result.daily++
    }
    result.advanceWins+=Number(advancedScore<simpleScore)
    const newDays=truthfulSpends.slice(0,7)
    const statement:MatchObservation[]=[]
    const alerts:MatchObservation[]=[]
    const duplicates = new Set<string>()
    for (const [day,amounts] of newDays.entries()) {
      history.push({on:addDays(on,day),amountsMinor:amounts})
      for (const [entry,amount] of amounts.entries()) {
        const reference=String(seed*100000000+week*10000+day*100+entry)
        const merchant=['university pharmacy','groceries market','bus operator'][entry%3]
        const cash = rng() < profile.cashShare
        const method=cash?'cash':'upi'
        const base={ direction:'debit' as const,amountMinor:amount,on:addDays(on,day),merchant,accountId:'liquid',method }
        statement.push({...base,id:'s:'+reference,source:'statement',on:addDays(base.on,Math.floor(rng()*4)),reference})
        if (rng()<profile.alertDrop || cash) continue
        const alert={...base,id:'a:'+reference,source:'sms' as const,reference,rawHash:'raw:'+reference}
        alerts.push(alert)
        result.observedMatchCount++
        if (rng()<.02) {
          alerts.push({...alert,id:'z:'+reference})
          duplicates.add('z:'+reference)
          result.duplicateCount++
        }
      }
    }
    const matched = matchObservations(alerts,statement)
    result.matchedCount+=matched.links.length
    result.exactMatches+=matched.links.filter(link=>link.incomingId.slice(2)===link.existingId.slice(2)).length
    result.incorrectMatches+=matched.links.filter(link=>link.incomingId.slice(2)!==link.existingId.slice(2)).length
    result.unresolvedDuplicates += [...duplicates].filter(id=>!matched.duplicates.some(link=>link.observationId===id)).length
    if (week%4===0) recurring.push({id:`bill:${week}`,on:new Date(Date.UTC(2025,week/4,5)).toISOString().slice(0,10),amountMinor:120000,
      direction:'debit' as const,merchant:'internet provider',mandate:true})
    const posterior={units:5,shape:3.2,rate:27,elapsedDays:0}
    const stock=estimateCountStock(posterior,1,366)
    if(stock.runout.low!==null&&stock.runout.high!==null) {
      const trueRate=gamma(posterior.shape,1/posterior.rate,rng)
      let consumed=0
      let day=0
      for(;day<366 && consumed<posterior.units;day++) consumed+=poisson(trueRate,rng)
      result.supplyIntervals++
      result.coveredSupply+=Number(day>=stock.runout.low&&day<=stock.runout.high)
    }
    if(week%4===0) {
      const legs:TransportLeg[]=[{type:'walk',mean:13,sd:2},{type:'wait',headway:8},{type:'ride',mean:27,sd:4,delayProbability:.1,delayMean:9}]
      const limit=43+Math.floor(rng()*25)
      const outcome=evaluateTransport([{id:'train',departureMinute:0,fareMinor:6000,legs}],{
        deadline:'hard',deadlineMinute:limit,seed:`${seed}:${week}`,paths:800,
      }).evaluated[0]
      const actualRoute=evaluateTransport([{id:'train',departureMinute:0,fareMinor:6000,legs}],{
        deadline:'hard',deadlineMinute:limit,seed:`observed:${profile.kind}:${seed}:${week}`,paths:1,
      }).evaluated[0]
      result.transport.push({p:outcome.probabilityLate,event:actualRoute.probabilityLate===1})
    }
  }
  const proposals=detectRecurringSeries(recurring.slice(0,-1))
  result.seriesSuggested=proposals.length
  result.goodSeries=proposals.filter(series=>series.period==='monthly').length
  const scheduled=proposals[0]
  if (scheduled && recurring.length) {
    result.seriesDates++
    const weighted = [...scheduled.timing].sort((a,b)=>a.value-b.value)
    const total = sum(weighted.map(offset=>offset.weight))
    const bound = (probability:number) => {
      let remaining=total*probability
      return weighted.find(offset=>(remaining-=offset.weight)<=1e-12)?.value??0
    }
    const actual=recurring[recurring.length-1].on
    const first=addBusinessDays(scheduled.suggestedOn,bound(.1))
    const last=addBusinessDays(scheduled.suggestedOn,bound(.9))
    result.coveredDates+=Number(first<=actual&&actual<=last)
  }
  return result
}

const stages: readonly Stage[] = ['development','validation','release']
export function runWorlds(stage: Stage) {
  if(!stages.includes(stage)) throw new Error('Choose development, validation or release.')
  const origins=stage==='release'?52:stage==='validation'?26:16
  const summaries=profiles.map(profile=>({kind:profile.kind,rows:seeds[stage].map(seed=>household(profile,seed,origins))}))
  const all=summaries.flatMap(profile=>profile.rows)
  const aggregate = (key: keyof Result) => sum(all.map(row=>typeof row[key]==='number'?row[key] as number:0))
  const ratio=(top:keyof Result,bottom:keyof Result)=>aggregate(bottom)>0?aggregate(top)/aggregate(bottom):0
  const obs=all.flatMap(row=>row.transport)
  const x=average(obs.map(row=>row.p))
  const y=average(obs.map(row=>Number(row.event)))
  const slope=sum(obs.map(row=>(row.p-x)*(Number(row.event)-y)))/Math.max(1e-12,sum(obs.map(row=>(row.p-x)**2)))
  const metrics:MoneyHarnessMetrics={
    matchingPrecision:ratio('exactMatches','matchedCount'),matchingRecall:ratio('exactMatches','observedMatchCount'),
    duplicateRate:ratio('unresolvedDuplicates','duplicateCount'),seriesPrecision:ratio('goodSeries','seriesSuggested'),
    nextDateCoverage:ratio('coveredDates','seriesDates'),forecastSkillShare:ratio('advanceWins','origins'),
    forecastCoverage:ratio('covered','daily'),reserveBreachRate:ratio('advancedBreaches','origins'),timingRobust:all.every(row=>row.timingRobust),
    supplyCoverage:ratio('coveredSupply','supplyIntervals'),transportReliabilitySlope:slope,
    latencyP95Ms:quantile(all.flatMap(row=>row.latency),.95)??0,hardViolations:aggregate('servedHardViolations'),
  }
  const gates={
    matching:metrics.matchingPrecision>=.998&&metrics.matchingRecall>=.99&&metrics.duplicateRate<=.005,
    series:metrics.seriesPrecision>=.9&&metrics.nextDateCoverage>=.75&&metrics.nextDateCoverage<=.85,
    forecast:metrics.forecastSkillShare>=.6&&metrics.forecastCoverage>=.87&&metrics.forecastCoverage<=.93,
    reserve:metrics.reserveBreachRate<=alpha+.01&&metrics.timingRobust,
    supplies:metrics.supplyCoverage>=.72&&metrics.supplyCoverage<=.88,
    transport:metrics.transportReliabilitySlope>=.8&&metrics.transportReliabilitySlope<=1.2,
    speed:metrics.latencyP95Ms<300,
  }
  return {schemaVersion:1,stage,seeds:seeds[stage],origins:aggregate('origins'),metrics,gates,
    nextDateTrials:aggregate('seriesDates'),
    baselineReserveBreachRate:ratio('simpleBreaches','origins'),baselineDisplayedMinor:aggregate('simpleDeployedMinor'),
    advancedDisplayedMinor:aggregate('advancedDeployedMinor'),
    worlds:summaries.map(({kind,rows})=>({kind,origins:sum(rows.map(row=>row.origins)),
      reserveBreaches:sum(rows.map(row=>row.advancedBreaches))})),
    liveGate:'unmeasured',attestation:false,
  }
}
