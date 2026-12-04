import { compareObservations, learnMatchModel, scoreComparison } from '../_shared/money/matching.ts'
import type { MatchModel, MatchObservation } from '../_shared/money/matching.ts'
import { clamp, sigmoid } from '../_shared/money/stats.ts'

export interface MatchLearningInput {
  examples: { incoming: MatchObservation; statement: MatchObservation; matched: boolean }[]
  unlabelled?: { incoming: MatchObservation; statement: MatchObservation }[]
  rejected: [string, string][]
}

interface Example {
  comparison: number[]
  matched: boolean
}

function hasBothOutcomes(examples: readonly Example[]) {
  const positives=examples.filter(example=>example.matched).length
  return positives>=4&&examples.length-positives>=4
}

function brier(examples: readonly Example[], predict: (comparison: number[]) => number) {
  return examples.reduce((error,example)=>error+(predict(example.comparison)-Number(example.matched))**2,0) / examples.length
}

function calibrateScores(examples: readonly Example[], model: MatchModel) {
  const logits=examples.map(example=>logit(scoreComparison(example.comparison,model).probability))
  const observed=examples.filter(example=>example.matched).length
  let low=-8, high=8
  for (let step=0;step<24;step++) {
    const shift=(low+high)/2
    if (logits.reduce((total,value)=>total+sigmoid(value+shift),0)<observed) low=shift
    else high=shift
  }
  const shift=(low+high)/2
  return (probability: number) => sigmoid(logit(probability)+shift)
}

function logit(probability: number) {
  const bounded=clamp(probability,1e-6,1-1e-6)
  return Math.log(bounded/(1-bounded))
}

function eligibleComparison(incoming: MatchObservation, statement: MatchObservation) {
  const comparison=compareObservations(incoming,statement)
  // Exact references use a separate independently attested rule.
  return comparison[0]===1&&comparison[1]===0&&comparison[2]<=2&&comparison[4]===0 ? comparison : null
}

/** Evaluate on later owner-reviewed alerts. All alternatives from one alert stay in the same split. */
export function fitOwnerMatches(input?: MatchLearningInput) {
  if (!input||!Array.isArray(input.examples)||input.examples.length>150) return undefined
  const groups=new Map<string,{on:string;examples:Example[]}>()
  for (const row of input.examples) {
    const {incoming,statement,matched}=row
    const comparison=eligibleComparison(incoming,statement)
    if (!comparison) continue
    const completedOn=incoming.on>statement.on ? incoming.on : statement.on
    const group=groups.get(incoming.id)??{on:completedOn,examples:[]}
    if (completedOn>group.on) group.on=completedOn
    group.examples.push({comparison,matched})
    groups.set(incoming.id,group)
  }
  const ordered=[...groups].sort(([idA,a],[idB,b])=>a.on.localeCompare(b.on)||idA.localeCompare(idB)).map(([,row])=>row)
  if (ordered.length<20) return undefined
  const heldOut=Math.max(4,Math.floor(ordered.length/5))
  const heldOutStart=ordered[ordered.length-2*heldOut].on
  const evaluationStart=ordered[ordered.length-heldOut].on
  const training=ordered.slice(0,-2*heldOut).filter(group=>group.on<heldOutStart).flatMap(group=>group.examples)
  const calibration=ordered.slice(-2*heldOut,-heldOut).filter(group=>group.on<evaluationStart).flatMap(group=>group.examples)
  const evaluation=ordered.slice(-heldOut).flatMap(group=>group.examples)
  if (![training,calibration,evaluation].every(hasBothOutcomes)) return undefined

  const unlabelled=(input.unlabelled??[]).slice(0,160).flatMap(({incoming,statement})=>{
    if (incoming.on>=heldOutStart||statement.on>=heldOutStart||groups.has(incoming.id)) return []
    const comparison=eligibleComparison(incoming,statement)
    return comparison ? [{comparison}] : []
  }).slice(0,training.length)
  const model=learnMatchModel([...training,...unlabelled])
  const calibrate=calibrateScores(calibration,model)
  const baseline=brier(evaluation,comparison=>scoreComparison(comparison).probability)
  const adjusted=brier(evaluation,comparison=>calibrate(scoreComparison(comparison,model).probability))
  return adjusted+.005<baseline ? {model,calibrate} : undefined
}
