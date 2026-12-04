import { analyzeRuleExperiment, estimatePolicyEffect } from '../_shared/money/evaluation.ts'
import { dayNumber, moneyAdd, moneyInt, moneyRound } from '../_shared/money/stats.ts'

export interface ExperimentPeriod {
  id: string
  version: number
  watermark: string
  design: 'abab' | 'before_after'
  metric: 'purchase_count' | 'category_spend'
  status: string
  coverage: { preWeeks: number; postWeeks: number }
  controlIds?: string[]
  days: { on: string; value: number; enabled: boolean; controls?: number[] }[]
}

/** Close only complete weeks in assignment order. A zero has the scope of the recorded ledger. */
export function evaluateExperiment(period: ExperimentPeriod) {
  if (period.status!=='stopped'||!Array.isArray(period.days)||period.days.length>112||
    !['abab','before_after'].includes(period.design)||!['purchase_count','category_spend'].includes(period.metric)) return null
  const controls = period.controlIds ?? []
  if (!Array.isArray(controls) || controls.length > 4 || new Set(controls).size !== controls.length ||
    controls.some(id => typeof id !== 'string' || !id.length) ||
    controls.length && (period.design !== 'before_after' || period.metric !== 'category_spend')) return null
  const first=dayNumber(period.days[0]?.on??'')
  if (!Number.isFinite(first)||period.days.some((row,index)=>dayNumber(row.on)!==first+index||
    !moneyInt(row.value)||typeof row.enabled!=='boolean'||period.metric==='purchase_count'&&row.value<0)) return null
  if (period.days.some(row => row.controls === undefined ? controls.length > 0 :
    !Array.isArray(row.controls) || row.controls.length !== controls.length || !row.controls.every(moneyInt))) return null
  const weeks: { enabled:boolean; targetMinor:number; controls:number[] }[]=[]
  for(let offset=0;offset+7<=period.days.length;offset+=7) {
    const days=period.days.slice(offset,offset+7)
    const enabled=days[0].enabled
    if(days.some(day=>day.enabled!==enabled)) return null
    weeks.push({enabled,targetMinor:moneyAdd(...days.map(day=>day.value)),
      controls:controls.map((_, index) => moneyAdd(...days.map(day => day.controls![index])))})
  }
  const metric=period.metric==='purchase_count'?'recorded purchase count':'recorded net category spending in paise'
  if(period.design==='abab') {
    if(period.days.length!==56||period.coverage.postWeeks<8||
      weeks.some((week,index)=>index%2===0&&week.enabled===weeks[index+1].enabled)) return null
    const estimate=analyzeRuleExperiment(weeks)
    if(!estimate) return null
    return finalize(estimate,[
      `Eight complete assigned weeks compare weekly ${metric} with the rule enabled and disabled.`,
      'The 90% interval adjusts for lag-one dependence. Assignments describe the rule schedule, and the outcome covers the recorded ledger.',
    ])
  }
  if(weeks.length<12||period.coverage.preWeeks<8||period.coverage.postWeeks<weeks.length-8||
    weeks.slice(0,8).some(week=>week.enabled)||weeks.slice(8).some(week=>!week.enabled)) return null
  const estimate=estimatePolicyEffect(weeks.slice(0,8),weeks.slice(8),`${period.id}:${period.version}`)
  if(!estimate||estimate.lowMinor===null||estimate.highMinor===null) return null
  const used=estimate.controlsUsed.length
  return finalize({...estimate,lowMinor:estimate.lowMinor,highMinor:estimate.highMinor},[
    `Uses eight complete baseline weeks and ${weeks.length-8} complete comparison weeks of ${metric}.`,
    used ? `The observational 90% interval adjusts for recorded spending in ${used} comparison ${used===1?'category':'categories'} outside the rule's scope.` :
      'The observational 90% interval uses a local-level baseline.',
    'Outside changes and unrecorded payments may affect the estimate.',
  ])
}

function finalize(estimate:{estimateMinor:number;lowMinor:number;highMinor:number},basis:string[]) {
  const estimateMinor=moneyRound(estimate.estimateMinor)
  return {estimateMinor,lowMinor:Math.min(estimateMinor,moneyRound(estimate.lowMinor)),
    highMinor:Math.max(estimateMinor,moneyRound(estimate.highMinor)),basis}
}
