import {useEffect, useState} from 'react'
import type {RunSource} from '../../data/habits/registry'
import {workflowOptions} from '../../data/habits/workflowLinks'
import {isFlagOn} from '../../flags'

export function WorkflowChoice({source, choose}: {source: RunSource; choose: (source: RunSource) => void}) {
  const [choices,setChoices] = useState<{title:string; value: RunSource}[]>([])
  const [reason,explain] = useState('Checking available workflow revisions…')
  useEffect(() => {
    let live = true
    workflowOptions().then(({tasks,plans}) => {
      if (!live) return
      setChoices(plans.map(({task,plan}) => ({
        title: tasks.find(t => t.task_ref === task)!.title + ' · ' + plan.plan_id + ' v' + plan.revision,
        value: {task,plan:plan.plan_id,revision:plan.revision},
      })))
      explain(plans.length ? '' : 'Publish a workflow before using its summary.')
    }).catch(() => { if (live) explain('Workflow revisions unavailable. Check your access.') })
    return () => { live = false }
  },[])
  if (!isFlagOn('workflows')) return <p>Workflows are off. No run total is available.</p>
  const index = choices.findIndex(({value}) => value.task === source.task && value.plan === source.plan &&
    value.revision === source.revision)
  return <label>Workflow revision<select required value={index >= 0 ? index : ''}
    onChange={e => { if (e.target.value) choose(choices[Number(e.target.value)].value) }}>
    <option value="">Choose a saved workflow</option>
    {choices.map((entry,i) => <option key={i} value={i}>{entry.title}</option>)}
  </select>{reason || 'Only completed runs count. Approve access separately for each period.'}</label>
}
