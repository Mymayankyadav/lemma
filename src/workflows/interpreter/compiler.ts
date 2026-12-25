import type { PlanBlock, PlanBranch, PlanGroup, PlanNode, PlanRepeat, PlanRevision } from '../../contracts/index.ts'
import { validatePlan, type PlanCost } from '../plan/index.ts'

type FlatNode =
  | Exclude<PlanNode, PlanBranch | PlanRepeat | PlanGroup>
  | (PlanGroup & { readonly outputs: readonly [{readonly name: 'pages'; readonly value_type: 'table'; readonly unit: 'none'}] })
  | (Omit<PlanBranch, 'then_block' | 'else_block'> & { then_pc: number; else_pc: number })
  | (Omit<PlanRepeat, 'body'> & { body_pc: number })

export type Instruction = Readonly<FlatNode & { next: number | null }>
export type Program = Omit<PlanRevision, 'root'> & {
  readonly instruction_version: 1
  readonly instructions: readonly Instruction[]
  readonly maximum: PlanCost
}

/** Lower only validated, structured control flow. No offsets come from the draft. */
export function compilePlan(data: unknown): Program {
  const { plan, cost } = validatePlan(data)
  const { root, ...header } = plan
  const rows: { node: PlanNode; after: PlanNode | null }[] = []
  const offsets = new Map<string, number>()

  function emit(block: PlanBlock, continuation: PlanNode | null) {
    block.nodes.forEach((node, i) => {
      const after = block.nodes[i + 1] ?? continuation
      offsets.set(node.node_id, rows.length)
      rows.push({ node, after })
      if (node.kind === 'branch') {
        emit(node.then_block, after)
        emit(node.else_block, after)
      } else if (node.kind === 'repeat') {
        emit(node.body, node)
      }
    })
  }
  emit(root, null)

  const entry = (block: PlanBlock) => offsets.get(block.nodes[0].node_id)!
  const instructions = rows.map(({ node, after }): Instruction => {
    const next = after && node.kind !== 'end' ? offsets.get(after.node_id)! : null
    if (node.kind === 'branch') {
      const { then_block, else_block, ...op } = node
      return Object.freeze({ ...op, then_pc: entry(then_block), else_pc: entry(else_block), next })
    }
    if (node.kind === 'repeat') {
      const { body, ...op } = node
      return Object.freeze({ ...op, body_pc: entry(body), next })
    }
    if (node.kind === 'group') {
      const pages = Object.freeze({name:'pages',value_type:'table',unit:'none'} as const)
      return Object.freeze({ ...node, outputs: Object.freeze([pages] as const), next })
    }
    return Object.freeze({ ...node, next })
  })
  return Object.freeze({ ...header, instruction_version: 1, instructions: Object.freeze(instructions), maximum: cost })
}
