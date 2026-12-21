import {routinesOn} from '../../workflows/routineFlags'

export type RoutineRequest={kind:'saved';name:string}|{kind:'cart'}

export function routineQuery(query:string,scope:string,privateMoney:boolean):RoutineRequest|null {
  if (!routinesOn() || privateMoney || !['all','life','lemma'].includes(scope)) return null
  const text=query.trim()
  const named=/^(?:run|start (?:my )?routine|use saved routine)\s+([\w][\w. -]{0,63})$/i.exec(text)
  if (named) return {kind:'saved',name:named[1]}
  if (/^(?:buy|order|shop for|prepare (?:a )?cart)\b/i.test(text)) return {kind:'cart'}
  return null
}
