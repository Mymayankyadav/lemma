import {lineOn} from '../../ui/line/flag';
import {LemmaError} from '../../data/api';
import {checked, fail} from '../../data/live/helpers';
import {getMode} from '../../data/mode';
import {libraryOwner} from '../reader/library/live';
import {researchEnabled} from './links';
import type {ResearchControl, ResearchDetail, ResearchRunRow, ResearchSourceRow} from './model';

const runFields = 'id,question,sub_questions,depth,budget,state,phase,pages_used,stop_reason,reader_ref,created_at,updated_at,deadline_at';
const listSize = 25;

async function researchOwner() {
  if (!researchEnabled() || getMode() !== 'live') throw new LemmaError('auth', 'Research is unavailable here.');
  return libraryOwner();
}

type RunCursor = Pick<ResearchRunRow, 'created_at' | 'id'>;

export async function readResearchRuns(cursor: RunCursor | null, signal: AbortSignal) {
  const {db, userId, verify} = await researchOwner();
  const query = db.from('life_research_runs').select(runFields).eq('owner_id', userId)
    .order('created_at', {ascending: false}).order('id', {ascending: false}).limit(listSize + 1).abortSignal(signal);
  if (cursor) query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
  const result = await query;
  verify();
  const rows = checked(result) as ResearchRunRow[];
  const runs = rows.slice(0, listSize);
  const last = runs.at(-1);
  const next = rows.length > listSize && last ? {id: last.id, created_at: last.created_at} : null;
  return {runs, next};
}

export async function readResearchRun(id: string, signal: AbortSignal): Promise<ResearchDetail | null> {
  const {db, userId, verify} = await researchOwner();
  const line=lineOn();
  const result = await db.from('life_research_runs').select(line ? runFields+',report_md' : runFields).eq('owner_id', userId).eq('id', id)
    .abortSignal(signal).maybeSingle();
  verify();
  if (result.error) fail(result.error);
  const run = result.data as ResearchRunRow | null;
  if (!run) return null;
  const sourceTable=db.from('life_research_sources');
  const sourceResult = await (line ? sourceTable.select('id,title,url,used_for,status,fetched_at') :
    sourceTable.select('id,title,url,used_for,status'))
    .eq('run_id', id).in('status', ['read', 'skipped', 'quarantined']).order('fetched_at').order('id').abortSignal(signal);
  verify();
  const sources = checked(sourceResult) as ResearchSourceRow[];
  if (line && run.report_md && sources.length) {
    const result = await db.from('life_research_findings').select('source_id,line,confidence')
      .eq('run_id',id).abortSignal(signal);
    verify();
    for (const finding of result.data??[]) {
      const row=sources.find(s=>s.id===finding.source_id);
      if (row) row.finding={line:finding.line,confidence:finding.confidence};
    }
  }
  return {run,sources};
}

export async function controlResearchRun(id: string, op: ResearchControl) {
  const {db, verify} = await researchOwner();
  const {data, error, response} = await db.functions.invoke<{ok?: boolean; deleted?: boolean}>(
    'mcp/life?research=control', {body: {op, run_id: id}},
  );
  verify();
  if (response?.status === 401) throw new LemmaError('auth', 'Sign in to manage this run.');
  if (response?.status === 404) throw new LemmaError('not_found', 'This research run is unavailable.');
  if (response?.status === 409) throw new LemmaError('conflict', 'The run changed while you were viewing it.');
  if (error || data?.ok !== true || (op === 'delete' && data.deleted !== true)) {
    throw new LemmaError('server', 'Could not update this run. Try again.');
  }
}

/** Enable the connector only when the owner starts Research in their chat. */
export async function enableConnectorResearch() {
  const {db, userId, verify} = await researchOwner();
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await db.from('settings').select('flags').eq('user_id', userId).single();
    verify();
    const {flags} = checked(result) as {flags: Record<string, unknown>};
    if (flags.researchRuns === true) return;
    const saved = await db.from('settings').update({flags: {...flags, researchRuns: true}})
      .eq('user_id', userId).eq('flags', JSON.stringify(flags)).select('flags').maybeSingle();
    verify();
    if (saved.error) fail(saved.error);
    if (saved.data?.flags?.researchRuns === true) return;
  }
  throw new LemmaError('conflict', 'Your settings changed. Try starting Research again.');
}
