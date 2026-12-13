import type { QueryClient } from '@tanstack/react-query'

/** Every known journalled resource maps to the owner's affected query families.
 * Unknown future resources deliberately invalidate the whole owner cache.
 * Never invalidate the in-progress review-items queue on a change event. */
export const RESOURCE_KEYS: Readonly<Record<string, readonly string[]>> = {
 attempts:['atlas-model','profile','track','themes','bridges','attempts','adaptive','home'],
 attempt_tags:['atlas-model','profile','track','attempts','atlas'],
 instruction_events:['atlas-model','profile','track','adaptive'],
 atlas_links:['atlas-model','atlas','themes','bridges','proposals'],
 model_fits:['atlas-model','track','adaptive'],
 actions: ['history'], action_changes: ['history'],
 subjects: ['subjects', 'projects', 'project', 'atlas', 'home'],
 projects: ['projects', 'project', 'home', 'atlas', 'plan-revisions'],
 concepts: ['atlas', 'project', 'checkpoint', 'home', 'exam-attempts'],
 exam_sittings: ['exam','exam-attempts','home'],
 exam_attempts: ['exam-attempts','home'],
 card_ideas: ['card-ideas','home'],
 concept_links: ['atlas', 'project', 'checkpoint'],
 checkpoint_concepts: ['project', 'checkpoint', 'atlas'],
 checkpoint_prereqs: ['project', 'checkpoint', 'atlas'],
 checkpoint_sources: ['project', 'checkpoint', 'source-transcript-stats'],
 checkpoints: ['project', 'checkpoint', 'home', 'atlas'],
 sessions: ['sessions', 'session', 'project', 'home'],
 session_events: ['sessions', 'session', 'project', 'home'],
 session_event_corrections: ['sessions', 'session', 'project', 'home'],
 misconceptions: ['session', 'atlas', 'project'],
 diagnostics: ['session', 'checkpoint', 'project', 'home'],
 sources: ['projects', 'project', 'home', 'source-transcript-stats', 'source-transcript-page'],
 source_pages: ['source-transcript-page', 'source-transcript-stats', 'project'],
 source_revisions: ['source-transcript-stats', 'source-transcript-page', 'project'],
 source_page_revisions: ['source-transcript-stats', 'source-transcript-page'],
 proposals: ['proposals', 'proposal', 'home', 'project', 'plan-revisions','card-ideas'],
 proposal_drafts: ['proposals', 'proposal', 'home', 'project'],
 notes: ['cards', 'card', 'cards-page', 'decks', 'atlas', 'home'],
 cards: ['cards', 'card', 'cards-page', 'decks', 'home', 'insights', 'review-log'],
 card_comments: ['card-comments-page', 'card'],
 reviews: ['card', 'card-history-page', 'cards', 'cards-page', 'decks', 'home', 'insights', 'review-log'],
 review_corrections: ['card', 'card-history-page', 'cards', 'home', 'insights', 'review-log'],
 styles: ['styles', 'project', 'projects'],
 settings: ['settings', 'notify-preview', 'home'],
 tasks: ['tasks', 'task', 'home', 'calendar', 'planner', 'day-plans'],
 deadlines: ['deadlines', 'tasks', 'home', 'calendar', 'planner'],
 calendar_blocks: ['calendar', 'focus', 'time-log', 'home', 'planner', 'day-plans'],
 study_entries: ['focus', 'time-log', 'home', 'calendar', 'progress'],
 study_intervals: ['focus', 'time-log', 'home', 'calendar', 'progress'],
 study_events: ['focus', 'time-log', 'progress', 'home'],
 study_goals: ['home', 'progress', 'focus'],
 presets: ['presets', 'focus', 'settings'],
 day_plans: ['day-plans', 'planner', 'calendar', 'home', 'ritual'],
 day_plan_items: ['day-plans', 'planner', 'calendar', 'home', 'ritual'],
 practice_topics: ['practice', 'calendar', 'home', 'progress'],
 practice_events: ['practice', 'calendar', 'home', 'progress'],
 parked_thoughts: ['focus', 'parked-thoughts', 'home'],
 overlap_acknowledgements: ['calendar', 'planner', 'day-plans'],
 review_runs: ['review-run', 'review-log', 'home'],
 review_run_items: ['review-run', 'review-log', 'home'],
 pending_commands: ['home', 'proposals'],
 notifications: ['notifications-recent', 'notify-preview', 'home'],
 notify_holds: ['notify-holds', 'notify-preview'],
 push_devices: ['push-devices', 'notify-preview'],
 record_aliases: ['atlas', 'project', 'source-transcript-stats'],
 command_receipts: ['history'],
}

export function ownerChangePrefixes(resources:readonly string[],reset=false):Set<string>|null{
 if(reset||resources.some(resource=>!Object.prototype.hasOwnProperty.call(RESOURCE_KEYS,resource)))return null
 const prefixes=new Set(resources.flatMap(resource=>RESOURCE_KEYS[resource]??[]))
 // Adaptive state depends on these same owner facts; undo and connector writes must refresh it too.
 if(resources.some(resource=>['settings','projects','checkpoints','checkpoint_prereqs','checkpoint_concepts','concepts','concept_links','sessions','misconceptions','cards','notes','reviews','study_intervals','calendar_blocks'].includes(resource)))prefixes.add('adaptive')
 if(prefixes.has('cards')||prefixes.has('decks')||prefixes.has('settings')){
  prefixes.add('v7-cards');prefixes.add('path-review-forecast');prefixes.add('next-study-due')
 }
 if(prefixes.has('calendar')){prefixes.add('calendar-ranges');prefixes.add('calendar-dues')}
 if(prefixes.has('progress'))prefixes.add('progress-study')
 return prefixes
}
export async function invalidateOwnerChanges(client:QueryClient,resources:readonly string[],reset=false):Promise<void>{
 const prefixes=ownerChangePrefixes(resources,reset)
 if(prefixes===null){await client.invalidateQueries();return}
 await Promise.all([...prefixes].map(prefix=>client.invalidateQueries({queryKey:[prefix]})))
}
