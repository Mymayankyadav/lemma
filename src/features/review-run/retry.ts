import type {CardState,Rating,ReviewItem} from '../../data/types'
import type {ReviewQueue} from '../../lib/queue'

export interface RetryEntry {item:ReviewItem;remaining:number}

/** Older queues have no optimistic version. Each acknowledged card write advances a known version once. */
export function afterCardWrites(card:ReviewItem,writes:number):ReviewItem{
 return card.version===undefined?card:{...card,version:card.version+writes};
}

/** Again is a second pass of this round, not a new FSRS scheduling rule.
 * Persisted FSRS intervals remain untouched; the local retry becomes eligible
 * after two other answers (or sooner when the deck would otherwise be empty).
 */
export function afterRoundGrade(
 queue:ReviewQueue,
 pending:readonly RetryEntry[],
 card:ReviewItem,
 next:CardState,
 rating:Rating,
 now=Date.now(),
):{queue:ReviewQueue;pending:RetryEntry[]} {
 let waiting=pending.map(entry=>({...entry,remaining:entry.remaining-1}))
 // A successful answer completes this card for this round. FSRS still persists its next due time.
 const learning=queue.learning.filter(item=>item.cardId!==card.cardId)
 if(rating===1){
  const reviewed=afterCardWrites(card,1)
  waiting=[...waiting,{item:{...reviewed,state:{...next,due:new Date(now).toISOString()}},remaining:2}]
 }
 const ready=waiting.filter(entry=>entry.remaining<=0)
 let rest=waiting.filter(entry=>entry.remaining>0)
 const otherEligible=learning.some(item=>Date.parse(item.state.due)<=now+queue.settings.learnAheadMinutes*60000)
 if(!ready.length&&!otherEligible&&!queue.reviews.length&&!queue.fresh.length&&rest.length){
  ready.push(rest[0])
  rest=rest.slice(1)
 }
 return {queue:{...queue,learning:[...ready.map(entry=>entry.item),...learning]},pending:rest}
}
