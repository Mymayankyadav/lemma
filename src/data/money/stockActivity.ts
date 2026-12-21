import { validDay } from '../habits/registry'
import { addDays } from '../../lib/calendar'
import { revision, type Revision } from '../../habits/rules'
import type { SupplyItem, SupplyObservation } from './contract'
import { stockSummary, type ServingSize, type UsageFact, type UsageGoal } from './stockUsage'

export type StockActivity = Readonly<{
  version: number
  rows: readonly UsageFact[]
  goal: UsageGoal | null
  affected: string[]
  snooze: string | null
}>
export type StockCommand =
  | ({kind: 'link'; rule: Revision} & ServingSize)
  | {kind: 'change'; rule: Revision}
  | {kind: 'personal'; goalId: string}
  | {kind: 'household' | 'waste' | 'lost'; quantity: number}
  | {kind: 'correct'; servingId: string; on: string}
  | {kind: 'undo'; servingId: string}
  | {kind: 'snooze'}

export const stockGoalCommand = (kind: StockCommand['kind']) =>
  ['link','change','personal','correct','undo'].includes(kind)

export function checkActivity(value: StockActivity | null, today: string, goals: boolean) {
  if (!value || !Number.isSafeInteger(value.version) || !Array.isArray(value.rows) ||
      !Array.isArray(value.affected) || !value.affected.every(validDay) || (value.snooze !== null && !validDay(value.snooze))) throw Error('Stock unavailable')
  const goal = goals && value.goal ? {...value.goal,rule:revision(value.goal.rule)} : null
  if (goal && (!goal.size || goal.rule.bindings.length !== 1 || goal.rule.bindings[0].measure !== 'manual.checkins' ||
    goal.rule.condition.op !== 'count' || goal.rule.cycle.kind !== 'week')) throw Error('Goal unavailable')
  const summary = stockSummary(value.rows,today,goal?.size ?? null)
  return {...value,goal,summary}
}

// The local Money store keeps the same supply observations as the live ledger.
// Goal dates never alter physical observation dates or the linked receipt.
export type LocalActivity = {
  goal?: UsageGoal
  scheduled?: Revision
  affected?: string[]
  snooze?: string
  annotations: Record<string, {-readonly [K in keyof UsageFact]?: UsageFact[K]}>
}
export function localActivity(item: SupplyItem, observations: SupplyObservation[], today: string,
  journal: LocalActivity | undefined, goals: boolean): StockActivity {
  const rows = [...observations].reverse().map((row): UsageFact=>{
    const extra = journal?.annotations[row.id]
    const original: UsageFact = {id:row.id, revision:1, on:row.on, stockOn:row.on, entryId:row.entryId,
      quantity:row.levelState ? null : Number(row.quantity), kind:row.kind==='use' ? 'household' : row.kind}
    if (!goals && extra?.kind==='personal') return {...original,voided:extra.voided}
    return {...original,...extra}
  })
  const goal = goals && journal?.goal ? {...journal.goal,rule:journal.scheduled && journal.scheduled.effectiveOn<=today ?
    journal.scheduled : journal.goal.rule} : null
  return {version:item.version,rows,goal,affected:goals?journal?.affected??[]:[],snooze:journal?.snooze ?? null}
}

export function applyLocalStock(item: SupplyItem, journal: LocalActivity, today: string, command: StockCommand,
  newestFirst: readonly SupplyObservation[],
  record: (kind:'use'|'waste', quantity:number)=>string, adjust: (quantity:number)=>void) {
  if (journal.scheduled && journal.scheduled.effectiveOn<=today && journal.goal) {
    journal.goal = {...journal.goal,rule:journal.scheduled}
    delete journal.scheduled
  }
  const active = journal.goal
  switch (command.kind) {
    case 'link':
      if (active) return false
      journal.goal = {rule:revision(command.rule),alias:'servings',
        size:{packQuantity:command.packQuantity,servingsPerPack:command.servingsPerPack}}
      break
    case 'change':
      if (!active || command.rule.id!==active.rule.id || command.rule.effectiveOn<=today) return false
      journal.scheduled=revision(command.rule)
      break
    case 'snooze': journal.snooze=addDays(today,1); break
    case 'correct': case 'undo': {
      const original = journal.annotations[command.servingId]
      if (!original || original.kind!=='personal' || original.voided || !original.quantity) return false
      if (command.kind==='correct') {
        if (!validDay(command.on) || command.on>today) return false
        journal.affected=[...new Set([...(journal.affected??[]),command.on])]
        original.on=command.on
      } else {
        // A later count or level already accounts for the serving, even on the
        // same day. Compare physical order, independent of any goal date edit.
        const serving = newestFirst.findIndex(row => row.id === command.servingId && row.kind === 'use')
        if (serving < 0) return false
        const baseline = newestFirst.findIndex(row => row.on <= today && (row.kind === 'count' || row.kind === 'level'))
        original.voided=true
        if (baseline < 0 || baseline > serving) adjust(original.quantity)
      }
      original.revision=item.version+1
      break
    }
    default: {
      const size = active?.size
      const quantity = command.kind==='personal' ? size && active?.rule.id===command.goalId && !active.rule.paused ?
        size.packQuantity / size.servingsPerPack : null : command.quantity
      if (!quantity || !Number.isFinite(quantity) || quantity<0 || item.estimatedQuantity==='' ||
          quantity>Number(item.estimatedQuantity)) return false
      const id=record(command.kind==='waste'?'waste':'use',quantity)
      journal.annotations[id]={kind:command.kind,quantity,revision:item.version+1,
        goalId:command.kind==='personal'?command.goalId:undefined}
      adjust(-quantity)
    }
  }
  item.version++
  return true
}
