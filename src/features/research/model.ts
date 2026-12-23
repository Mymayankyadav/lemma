import type {ResearchPhase, ResearchRun, ResearchSource, ResearchState, ResearchStopReason} from '../../contracts';
import {lineOn} from '../../ui/line/flag';
import {chatLink} from '../../lib/chat';

export type ResearchRunRow = Pick<ResearchRun, 'question' | 'sub_questions' | 'depth' | 'budget' | 'state'> & {
  id: string;
  phase: ResearchPhase;
  pages_used: number;
  stop_reason: ResearchStopReason | null;
  reader_ref: string | null;
  report_md?: string | null;
  created_at: string;
  updated_at: string;
  deadline_at: string;
};
export type ResearchSourceRow = Pick<ResearchSource, 'title' | 'url' | 'used_for' | 'status'> & {
  id: string;
  fetched_at?: string | null;
  finding?: {line:string;confidence:'agree'|'own_page'|'differs'|'did_not_open'};
};
export type ResearchDetail = {run: ResearchRunRow; sources: ResearchSourceRow[]};
export type ResearchControl = 'pause' | 'resume' | 'stop' | 'delete';

export const researchDepths = {
  quick: {label: 'Quick', pages: 10, minutes: 5},
  standard: {label: 'Standard', pages: 30, minutes: 15},
  deep: {label: 'Deep', pages: 80, minutes: 45},
} as const satisfies {[Depth in ResearchRun['depth']]: Extract<ResearchRun, {depth: Depth}>['budget'] & {label: string}};

export function depthLabel(depth: ResearchRunRow['depth']) {
  return lineOn() && depth==='standard' ? 'Normal' : researchDepths[depth].label;
}

const phases: Record<ResearchPhase, string> = {
  planning: 'Planning', reading: 'Reading', checking: 'Checking', writing: 'Writing',
};
const activeStates: ReadonlySet<ResearchState> = new Set(['planned', 'running', 'paused']);
const stopped: Record<ResearchStopReason, string> = {
  manual: 'Stopped', page_budget: 'Stopped · page limit reached',
  time_budget: 'Stopped · time limit reached', global_stop: 'Stopped from browser controls',
};

export function runIsActive(run: ResearchRunRow, now = Date.now()) {
  return activeStates.has(run.state) && now < Date.parse(run.deadline_at);
}

export function runCanStop(run: ResearchRunRow) {
  return activeStates.has(run.state);
}

export function runPhase(run: ResearchRunRow, now = Date.now()) {
  if (activeStates.has(run.state) && !runIsActive(run, now)) return stopped.time_budget;
  switch (run.state) {
    case 'planned':
    case 'running': return phases[run.phase];
    case 'paused': return `Paused · ${phases[run.phase]}`;
    case 'done': return 'Done';
    case 'failed': return 'Failed';
    case 'stopped': return run.stop_reason ? stopped[run.stop_reason] : 'Stopped';
  }
}

export function elapsedMinutes(run: ResearchRunRow, now: number) {
  const end = activeStates.has(run.state) ? now : Date.parse(run.updated_at);
  const elapsed = Math.min(end, Date.parse(run.deadline_at)) - Date.parse(run.created_at);
  return Math.max(0, Math.min(run.budget.minutes, Math.floor(elapsed / 60_000)));
}

const publicOrigin = /^https?:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[0-9]{1,5})?$/;

export function researchOrigins(input: string) {
  const sites = new Set<string>();
  for (const value of input.split(/[\n,]/).map(part => part.trim()).filter(Boolean)) {
    let url: URL;
    try { url = new URL(value.includes('://') ? value : `https://${value}`); }
    catch { throw new Error('Enter a public website in each site field.'); }
    if (url.username || url.password || url.origin.length > 267 || !publicOrigin.test(url.origin)) {
      throw new Error('Enter a public website in each site field.');
    }
    sites.add(url.origin);
    if (sites.size > 20) throw new Error('Use up to 20 preferred and 20 avoided sites.');
  }
  return [...sites];
}

export function researchChatHref(data: Pick<ResearchRun, 'question' | 'depth' | 'prefer' | 'avoid'>) {
  return chatLink('claude', [
    'Use the Lemma research tool to start a run with the request below.',
    'Plan the research, use read-only public lookups within the run budget, save a cited Markdown report to the Reader, and finish the run.',
    JSON.stringify({op: 'start', data: {...data, visible: false}}),
  ].join('\n\n'));
}
