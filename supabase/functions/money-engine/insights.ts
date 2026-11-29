import { decodeNarration } from '../_shared/money/evidence.ts'
import { changePointUpdate, entryAnomalies } from '../_shared/money/evaluation.ts'
import { calibrateCategoryModel, categoriseObservation, compareObservations, learnMatchModel, matchObservations, normaliseMerchant, rankCategoryReviews, trainCategoryModel } from '../_shared/money/matching.ts'
import type { CategoryModel, CategoryObservation, CategoryRule, MatchObservation } from '../_shared/money/matching.ts'
import { detectRecurringSeries } from '../_shared/money/series.ts'
import { cleanText, dayNumber, median, moneyInt } from '../_shared/money/stats.ts'

export interface InsightEntry {
  id: string
  on: string
  occurredAt?: string
  kind: string
  amountMinor: number
  merchant?: string
  categoryId?: string
  accountId?: string
  counterpartyId?: string
  reference?: string
  method?: string
}
export interface InsightInput {
  id: string
  owner: string
  watermark: string
  entries: InsightEntry[]
  observations?: MatchObservation[]
  categories?: { id: string; key: string }[]
  categoryRules?: CategoryRule[]
  reconciliations?: { id: string; status: string; differenceMinor: number; unmatchedEntries: number; unmatchedRows: number }[]
  series?: { label: string; status: string; kind: string }[]
  asOfOn?: string
}

export interface InsightSuggestion {
  kind: 'match_uncertain' | 'category_uncertain' | 'duplicate_suspect' | 'series_confirm' | 'reconcile_difference'
  refId: string
  label: string
  detail: string
  priority: number
  meta?: Record<string, unknown>
}

const dictionarySeeds: readonly { category: string[]; patterns: (keyof Omit<CategoryRule,'category'>)[]; token: string }[] = [
  {category:['delivery','food_delivery','dining'],patterns:['vpaHandle','merchant'],token:'swiggy'},
  {category:['delivery','food_delivery','dining'],patterns:['vpaHandle','merchant'],token:'zomato'},
  {category:['groceries','food_groceries'],patterns:['vpaHandle','merchant'],token:'bigbasket'},
  {category:['groceries','food_groceries'],patterns:['vpaHandle','merchant'],token:'blinkit'},
  {category:['transport','commute'],patterns:['vpaHandle','merchant'],token:'irctc'},
  {category:['utilities','bills'],patterns:['vpaHandle','merchant'],token:'tata power'},
  {category:['fees','bank_fees'],patterns:['method'],token:'fee'},
]

function fitCategories(entries: InsightEntry[], unknown: ReadonlySet<string>) {
  const makeInput = (entry:InsightEntry):CategoryObservation=>{
    const decoded=decodeNarration(entry.merchant??'')
    const hour=entry.occurredAt ? new Date(Date.parse(entry.occurredAt)+330*60_000).getUTCHours() : undefined
    return {merchant:entry.merchant??'',amountMinor:Math.abs(entry.amountMinor),vpa:decoded.vpa,
      method:entry.method??decoded.method,accountId:entry.accountId,on:entry.on,hour}
  }
  const rows=entries.filter(row=>row.categoryId && !unknown.has(row.categoryId) && row.amountMinor<0 && row.merchant)
    .map(row=>({input:makeInput(row),category:row.categoryId!}))
  let model:CategoryModel|undefined
  if(rows.length>=50) {
    const holdout=rows.length>=100 ? rows.slice(-Math.min(200,Math.floor(rows.length/5))) : []
    const fit=trainCategoryModel(rows.slice(0,rows.length-holdout.length))
    model=holdout.length ? calibrateCategoryModel(fit,holdout) : fit
  }
  return {model,makeInput}
}

function suggestCategories(input: InsightInput, entries: InsightEntry[]): InsightSuggestion[] {
  const available = input.categories ?? []
  const availableIds = new Set(available.map(row=>row.id))
  const rules = (input.categoryRules ?? []).filter(rule=>availableIds.has(rule.category))
  const unknown = new Set(available.filter(category=>category.key.startsWith('uncategorised.')).map(category=>category.id))
  const {model,makeInput} = fitCategories(entries,unknown)
  const dictionary = dictionarySeeds.flatMap(seed => {
    const category=available.find(row=>seed.category.includes(row.key.split('.').at(-1)!))?.id
    return category ? seed.patterns.map(pattern=>({category,[pattern]:seed.token})) : []
  })
  const uncategorised = entries.filter(entry=>(!entry.categoryId||unknown.has(entry.categoryId)) && entry.amountMinor<0 && ['purchase','expense','fee'].includes(entry.kind))
    .map(entry=>{
      const choice=categoriseObservation(makeInput(entry),rules,dictionary,model)
      return {entry,choice,amountMinor:Math.abs(entry.amountMinor),probability:choice.probability,kindWeight:choice.category?1.25:1}
    })
  return rankCategoryReviews(uncategorised).map(({entry,choice}):InsightSuggestion=>({
    kind:'category_uncertain', refId:entry.id, label:choice.category?'Review category suggestion':'Assign a spending category',
    detail:choice.category?'The suggested category is ready for your review.':'A category lets this entry contribute to envelopes and forecasts.',
    priority:choice.category?2+choice.probability:1,
    meta:choice.category ? {categoryId:choice.category,probability:choice.probability,source:choice.source}:undefined,
  }))
}

function suggestSeries(input: InsightInput, entries: InsightEntry[]): InsightSuggestion[] {
  const existing=new Set((input.series??[]).filter(row=>row.status!=='ended').map(row=>normaliseMerchant(row.label)))
  const occurrences=entries.filter(row=>row.merchant && ['purchase','expense','fee','income'].includes(row.kind) && row.amountMinor!==0).map(row=>{
    const decoded=decodeNarration(row.merchant??'')
    return {id:row.id,on:row.on,amountMinor:Math.abs(row.amountMinor),direction:row.amountMinor<0?'debit' as const:'credit' as const,
      merchant:row.merchant,counterpartyId:row.counterpartyId,vpa:decoded.vpa,
      mandate:row.method==='nach'||decoded.method==='mandate'}
  })
  const details=new Map(entries.map(entry=>[entry.id,entry]))
  return detectRecurringSeries(occurrences).flatMap(proposal=>{
    const refId=proposal.occurrences[proposal.occurrences.length-1]
    const detail=details.get(refId)
    const name=cleanText(detail?.merchant??'',96)
    if(!name||existing.has(normaliseMerchant(name))) return []
    return [{
      kind:'series_confirm' as const,refId,label:'Possible recurring payment',
      detail:`Found ${proposal.occurrences.length} entries with a ${proposal.period.replace(/_/g,' ')} pattern.`,
      priority:3+proposal.confidence,meta:{
        series:{
          label:name,kind:proposal.direction==='credit'?'income':'expense',amountMinor:proposal.amount.centerMinor,
          nextOn:proposal.suggestedOn,...(detail?.accountId?{accountId:detail.accountId}:{}),
          ...(['weekly','monthly','yearly'].includes(proposal.period)?{cadence:proposal.period}:{}),
        },
        period:proposal.period,days:proposal.days,confidence:proposal.confidence,
        timing:proposal.timing,amount:proposal.amount,occurrenceCount:proposal.occurrences.length,
      },
    }]
  }).slice(0,5)
}

function subscriptionPriceChanges(entries: readonly InsightEntry[]): InsightSuggestion[] {
  const groups=new Map<string,InsightEntry[]>()
  for(const row of entries) {
    const merchant=normaliseMerchant(row.merchant??'')
    if(!merchant||row.amountMinor>=0||!['purchase','expense','fee'].includes(row.kind)) continue
    if(row.method!=='nach'&&decodeNarration(row.merchant??'').method!=='mandate') continue
    const key=row.counterpartyId??merchant
    const history=groups.get(key)??[]
    history.push(row)
    groups.set(key,history)
  }
  return [...groups.values()].flatMap((history):InsightSuggestion[]=>{
    if(history.length<6) return []
    const amount=history.slice(0,-1).map(entry=>Math.abs(entry.amountMinor))
    const usual=median(amount)
    const latest=history[history.length-1]
    if(Math.abs(latest.amountMinor)<usual*1.15||usual<=0) return []
    const prior={mean:Math.log(usual),weight:.5,shape:2,scale:.15}
    let state:ReturnType<typeof changePointUpdate>=[]
    for(const row of history) state=changePointUpdate(state,Math.log(Math.abs(row.amountMinor)),prior)
    const probability=state.find(run=>run.length===0)?.probability??0
    const priorNear=amount.slice(-5).every(value=>Math.abs(value-usual)<=Math.max(100,.02*usual))
    if(probability<.8&&!priorNear) return []
    return [{kind:'category_uncertain',refId:latest.id,label:'Recurring payment amount increased',
      detail:'The latest mandate amount is above its previous range. Review the payment and its next date.',
      priority:4.5,meta:{previousMinor:usual,newMinor:Math.abs(latest.amountMinor),changeProbability:probability}}]
  }).slice(0,5)
}

function fitOwnerMatches(incoming:readonly MatchObservation[],posted:readonly MatchObservation[]) {
  const byDate = new Map<number,MatchObservation[]>()
  for(const row of posted) {
    const day=dayNumber(row.on)
    const group=byDate.get(day)??[]
    group.push(row)
    byDate.set(day,group)
  }
  const training: {comparison:number[];matched?:boolean}[]=[]
  const seen = new Set<string>()
  for(const row of incoming) {
    if(!['sms','notification'].includes(row.source)||row.rawHash&&seen.has(row.rawHash)) continue
    if(row.rawHash) seen.add(row.rawHash)
    const on=dayNumber(row.on)
    if(!Number.isFinite(on)) continue
    for(let day=on-3;day<=on+3;day++) for(const peer of byDate.get(day)??[]) {
      if(peer.direction!==row.direction||!row.accountId||peer.accountId!==row.accountId||peer.amountMinor!==row.amountMinor) continue
      const comparison=compareObservations(row,peer)
      const matched=comparison[0]===0?true:comparison[0]===2?false:undefined
      training.push({comparison,matched})
      if(training.length===400) break
    }
    if(training.length>=400) break
  }
  if(training.length<24||training.filter(pair=>pair.matched===true).length<8||
    training.filter(pair=>pair.matched===false).length<8) return undefined
  return learnMatchModel(training)
}

function suggestMatches(observations: readonly MatchObservation[]): InsightSuggestion[] {
  const posted=observations.filter(row=>row.source==='statement')
  const independent=observations.filter(row=>row.source!=='statement')
  const output=matchObservations(independent,posted,{model:fitOwnerMatches(independent,posted)})
  const exactUnique = new Set(output.links.filter(row=>row.exactReference&&row.role==='primary').map(row=>row.incomingId))
  const entryIds=new Map(posted.map(row=>[row.id,row.entryId]))
  const review=new Map<string,InsightSuggestion>()
  for(const candidate of [...output.links,...output.review]){
    const {incomingId,existingId,probability}=candidate
    if(review.has(incomingId)) continue
    review.set(incomingId,{
      kind:'match_uncertain',refId:incomingId,
      label:candidate.exactReference?'Evidence matches an existing statement row':'Review possible matching evidence',
      detail:candidate.exactReference?'The source reference and payment details agree.':'The dates, amount and payee point to an existing payment.',
      priority:3+probability,
      meta:{existingObservationId:existingId,...(entryIds.get(existingId)?{entryId:entryIds.get(existingId)}:{}),
        probability,exactReference:candidate.exactReference,role:candidate.role,
        ...(exactUnique.has(incomingId)?{automaticProposed:true}:{})},
    })
  }
  return [...review.values()].slice(0,5)
}

export function moneyInsights(input: InsightInput): InsightSuggestion[] {
  if(!Array.isArray(input.entries)||input.entries.length>300 || (input.observations?.length??0)>400 ||
    (input.categories?.length??0)>100 || (input.categoryRules?.length??0)>100 ||
    (input.reconciliations?.length??0)>30 || (input.series?.length??0)>100) {
    throw new RangeError('The insight job exceeded its bounded source snapshot')
  }
  const entries=[...input.entries].filter(entry=>entry.id && moneyInt(entry.amountMinor) && Number.isFinite(dayNumber(entry.on)))
    .sort((a,b)=>a.on.localeCompare(b.on)||a.id.localeCompare(b.id))
  const rows=entries.filter(row=>row.merchant && row.kind!=='transfer' && row.amountMinor<0)
    .map(row=>({id:row.id,amountMinor:-row.amountMinor,counterparty:row.merchant!,reference:row.reference,
      observedAt:row.occurredAt??row.on+'T00:00:00Z',method:row.method,posted:true}))
  const anomalies:InsightSuggestion[]=entryAnomalies(rows).filter(item=>item.type!=='fee').reverse().slice(0,5).map(item=>({
    kind:item.type==='possible_double_charge'?'duplicate_suspect':'category_uncertain',refId:item.ids[item.ids.length-1],
    label:item.type==='possible_double_charge'?'Possible duplicate charge':'Check an unusually large purchase',
    detail:item.type==='possible_double_charge'?'Two posted amounts agree on date and payee but have different references.':
      'The counterparty is new and the amount is high compared with prior purchases.',
    priority:item.type==='possible_double_charge'?5:4,meta:{entryIds:item.ids},
  }))
  const reconciliations:InsightSuggestion[]=(input.reconciliations??[]).filter(row=>row.status==='open' &&
    [row.differenceMinor,row.unmatchedEntries,row.unmatchedRows].every(moneyInt)).slice(0,5)
    .map(row=>({kind:'reconcile_difference',refId:row.id,label:'Statement reconciliation has differences',
      detail:`${row.unmatchedRows} unlinked statement rows and ${row.unmatchedEntries} unlinked ledger entries.`,
      priority:6,meta:{differenceMinor:row.differenceMinor,unmatchedRows:row.unmatchedRows,unmatchedEntries:row.unmatchedEntries}}))
  const suggestions=[
    ...reconciliations,...anomalies,...subscriptionPriceChanges(entries),...suggestMatches(input.observations??[]),...suggestSeries(input,entries),...suggestCategories(input,entries),
  ]
  const selected=new Map<string,InsightSuggestion>()
  for(const suggestion of suggestions.sort((a,b)=>b.priority-a.priority || a.refId.localeCompare(b.refId))) {
    const key=JSON.stringify([suggestion.kind,suggestion.refId])
    if(!selected.has(key)) selected.set(key,suggestion)
  }
  return [...selected.values()].slice(0,20)
}
