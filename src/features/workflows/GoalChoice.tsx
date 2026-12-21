import {useEffect, useState} from 'react'
import type {PlanRevision} from '../../contracts'
import {isFlagOn} from '../../flags'
import {goalResource, goalTrigger, identifies} from '../../habits/links'
import type {Revision} from '../../habits/rules'
import {activeRevision, currentDay} from '../habits/model'
import {ownerGoalBook} from '../habits/store'
import type {Change} from './outline'

export function GoalChoice({plan,change}: {plan: PlanRevision; change: Change}) {
  const [options,setOptions] = useState<{name: string; rule: Revision}[]>([])
  const [reason,say] = useState('Checking current goals…')
  useEffect(() => {
    let live = true
    const book = ownerGoalBook()
    if (!book) { say('Enable goals and sign in to select a goal.'); return }
    book.list().then(({items,cached}) => {
      if (!live) return
      const choices = cached ? [] : items.flatMap(item => {
        const newest = item.revisions.at(-1)
        const rule = newest && activeRevision(item.revisions,currentDay(newest))
        return rule && !rule.paused && !item.meta.archived ? [{name:item.meta.name,rule}] : []
      })
      setOptions(choices)
      say(choices.length ? '' : 'No current goal is available. Refresh your goals and reconnect.')
    }).catch(() => { if (live) say('Goals are unavailable.') })
    return () => { live = false }
  },[])
  const input = goalTrigger(plan)
  if (!isFlagOn('habitGoals') || !input) return <p>Choose a goal resource and enable Goals to link a start.</p>
  const index = options.findIndex(({rule}) => identifies(input,rule))
  return <>
    <label>Start from goal<select value={index >= 0 ? index : ''} onChange={event => {
      if (!event.target.value) return
      const selected = options[Number(event.target.value)]
      change({...plan,resources:plan.resources.map(r => r === input ? goalResource(input.alias,selected.rule) : r)})
    }}>
      <option value="">Choose a goal revision</option>
      {options.map(({name,rule},i) => <option key={rule.id} value={i}>{name} · v{rule.version}</option>)}
    </select></label>
    <p>{reason || 'Only a live period closing can start this workflow. Correcting past periods starts nothing.'}</p>
    {plan.input_schema.length > 0 && <p role="status">Remove manual inputs before publishing an automatic start.</p>}
  </>
}
