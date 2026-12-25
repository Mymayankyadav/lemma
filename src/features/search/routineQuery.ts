import {routinesOn} from '../../workflows/routineFlags'

export type RoutineRequest={kind:'saved';name:string}|{kind:'cart'}

/** "run length encoding" reads like a routine name. Without the word routine, only a match gets a card. */
export const namesRoutine=(query:string)=>/\broutine\b/i.test(query)

export function routineQuery(query:string,scope:string,privateMoney:boolean):RoutineRequest|null {
  if (!routinesOn() || privateMoney || !['all','life','lemma'].includes(scope)) return null
  const text=query.trim()
  const named=/^(?:run|start (?:my )?routine|use saved routine)\s+([\w][\w. -]{0,63})$/i.exec(text)
  if (named) return {kind:'saved',name:named[1]}
  // "order topology" and a bare "order" are searches. An order names where to order from.
  if (/^(?:prepare (?:a )?cart\b|(?:buy|shop for)\s+\S|order\s(?:.*\s)?from\s+\S)/i.test(text)) return {kind:'cart'}
  return null
}
