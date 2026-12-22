import {useMemo, useSyncExternalStore} from 'react'
import {useLocation} from 'react-router'
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary'
import {workflowStore} from '../../data/workflows'
import {destination, type Destination} from '../../data/workflows/runModel'
import {listWorkflowTasks} from '../../workflows/hosts'
import WorkflowLibrary from './Library'
import {OpenInputs} from './OpenInputs'
import {RunList, RunPage} from './RunPage'

function OwnerRuns({task, target}: {task: string; target?: Destination}) {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration)
  const store = useMemo(() => authOwner() ? workflowStore(task) : null, [task, generation])
  if (!store) return <p>Sign in to check your run.</p>
  return target ? <>
    <RunPage target={target} store={store}/>
    <OpenInputs key={[generation, task, target.run].join('/')} task={task} run={target.run}/>
  </> : <>
    <RunList key={generation + task} task={task} store={store}/>
    <OpenInputs key={[generation, task].join('/')} task={task}/>
  </>
}

export default function Page() {
  const {search} = useLocation()
  if (new URLSearchParams(search).has('run')) {
    const target = destination(search)
    return target ? <OwnerRuns task={target.task} target={target}/> :
      <p role="alert">Invalid run link. Open the run from your workflow library.</p>
  }
  return <WorkflowLibrary discover={listWorkflowTasks} runs={task => <OwnerRuns task={task}/>}/>
}
