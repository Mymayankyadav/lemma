import {listWorkflowTasks} from '../../workflows/hosts'
import WorkflowLibrary from './Library'

export default function Page() {
  return <WorkflowLibrary discover={listWorkflowTasks}/>
}
