// The command's text, citations and receipt remain valid independently of this proposal.
export type TutorWidgetRef = Readonly<{id:string; revision:number; digest:string; fallback:string}>

export function readTutorWidgetRef(value:unknown): TutorWidgetRef | undefined {
  if (!value || typeof value!=='object' || Array.isArray(value)) return
  const keys=['id','revision','digest','fallback']
  if (Object.keys(value).length!==keys.length || !keys.every(key=>Object.hasOwn(value,key))) return
  const {id,revision,digest,fallback}=value as Record<string,unknown>
  if (typeof id!=='string' || !/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(id) ||
      typeof revision!=='number' || !Number.isSafeInteger(revision) || revision<1 || revision>2147483647 ||
      typeof digest!=='string' || !/^[0-9a-f]{64}$/.test(digest) ||
      typeof fallback!=='string' || !fallback.trim() || fallback.length>2000 ||
      /[\p{Cc}\p{Cs}]/u.test(fallback.replaceAll('\n',''))) return
  return Object.freeze({id,revision,digest,fallback})
}

export const tutorWidgetHelp = 'Optional widgetRef {id,revision,digest,fallback} only for an approved Checkpoint Tutor package. Keep the full answer in body, including the exact plain fallback text. Never send code or data bindings.'

// Both connector transports use the existing authorizer. Do not put the proposal in the
// writer's request fingerprint, transcript or ordinary command receipt.
export function tutorCommandRpc(auth:{p_token_hash:string} | {
  p_owner:string; p_connector_hash:string; p_grant_operation_id:string|null
}, command: Record<string,unknown> | null) {
  const name='p_token_hash' in auth?'tutor_grant_command':'tutor_connector_command'
  if (command?.operation!=='reply') return {name,args:{...auth,p_command:command}}
  const {widgetRef,...p_command}=command
  const widget=readTutorWidgetRef(widgetRef)
  if (!widget || typeof p_command.body!=='string' || !p_command.body.includes(widget.fallback)) {
    return {name,args:{...auth,p_command}}
  }
  return {name:'tutor_widget_command',args:{...auth,p_command,p_widget:widget}}
}
