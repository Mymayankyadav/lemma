import {validatePlan, type PlanRevision} from '../../workflows/plan'
import {fileAliases, type InputBinding} from '../../workflows/fileInput'
import {fileInputStore, taskFilesOn, type InputContext} from './fileInputs'

// Match OS-L96. A document used to stage a write is not itself an
// attachment unless a file resource exposes a compatible port.
export function filePorts(plan: PlanRevision) {
  return plan.input_schema.filter(p => (p.value_type==='capture' || p.value_type==='document') &&
    fileAliases(p,plan.resources).length>0)
}
export type FileReview = Pick<ReturnType<typeof fileInputStore>, 'draft' | 'check'>
export const chooseFile = 'Input source: choose a file'

/** Use owner-reviewed task mappings only. Neither a typed file reference nor a
 * handle suggested by a workspace is evidence that this alias is available. */
export async function checkedFiles(context: InputContext, plan: PlanRevision,
  store: FileReview = fileInputStore(context.task)): Promise<InputBinding[]> {
  const ports = filePorts(validatePlan(plan).plan)
  if (!ports.length) return []
  if (!taskFilesOn() || plan.plan_id !== context.plan || plan.revision !== context.revision) throw Error(chooseFile)
  const rows = await store.draft(context)
  if (rows.length !== ports.length) throw Error(chooseFile)
  const result: InputBinding[] = []
  for (const port of ports) {
    const row = rows.find(r => r.port === port.name)
    if (!row || row.task !== context.task || !fileAliases(port,plan.resources).some(r => r.alias === row.alias) ||
        !(Date.parse(row.expires) > Date.now())) throw Error(chooseFile)
    const state = await store.check(row,'preview')
    if (state !== 'Ready') throw Error(state)
    result.push(row)
  }
  return result
}

export function sameFiles(before: readonly InputBinding[], after: readonly InputBinding[]) {
  return before.length === after.length && before.every((a,i) => {
    const b = after[i]
    return a.id === b.id && a.task === b.task && a.port === b.port && a.alias === b.alias &&
      a.version === b.version && a.number === b.number && a.reader === b.reader && Date.parse(a.expires) > Date.now()
  })
}

// File-backed runs require the separate, atomic OS-L96 transition.
export function standardResume(plan:PlanRevision|undefined) {
  if (!plan) return false
  try { return filePorts(validatePlan(plan).plan).length===0 }
  catch { return false }
}
