import { createClient } from '@supabase/supabase-js';
import { LemmaError } from '../../../data/api';
import { authGeneration, authOwner, authSignedOut } from '../../../data/authBoundary';
import { deviceSessionId, readDeviceSession } from '../../../data/deviceSession';
import { supabasePublishableKey, supabaseUrl } from '../../../data/env';
import { liveClient } from '../../../data/live/client';
import type { ReaderCheck, ReaderCheckAnswer, ReaderCommand, ReaderFigure, ReaderReceipt } from '../../../data/reader';
import type { AskCommand, AskIntent, PassageTurn } from './model';
import type { CitationPage } from './citations';

export type HandoffState = 'waiting' | 'listening' | 'stopped' | 'expired';
export type Handoff = { id: string; sourceId: string; state: HandoffState; sectionId: string | null; expiresAt: string; activityFrom?: string; activityUntil?: string; code?: string };
type HandoffCommand = { operation: 'start'; sourceId: string; operationId: string } |
  { operation: 'status'; id: string } | { operation: 'stop'; id: string; operationId: string };

export type ActivityRow = {
  action_no: number; table_name: string; op: string; section: string | null; previous_section: string | null;
  handoff: string | null; layer: string | null; cleared: string | null; turn_state: string | null;
  page: string | null; actions: { created_at: string; reader_handoff_id?: string | null };
};

export function readerIdentity(owner: string) {
  const generation = authGeneration();
  const started = readDeviceSession();
  function verify() {
    const current = authGeneration();
    const currentOwner = authOwner();
    const restored = generation === 0 && current === 1 && currentOwner === owner && started !== null;
    const saved = readDeviceSession();
    if (authSignedOut() || (currentOwner !== null && currentOwner !== owner) ||
        (generation !== current && !restored) || (saved && saved.ownerId !== owner) ||
        (started && (started.ownerId !== owner || saved?.sessionId !== started.sessionId))) {
      throw new LemmaError('auth', 'The signed-in account changed.');
    }
  }
  return { started, key: JSON.stringify([owner, started?.sessionId]), verify };
}

// As in the existing Reader client, pin each request to the verified session.
async function clientFor(owner: string) {
  const identity = readerIdentity(owner);
  identity.verify();
  const { data: { session }, error } = await liveClient().auth.getSession();
  if (error || !session || session.user.id !== owner || !supabaseUrl || !supabasePublishableKey) {
    throw new LemmaError('auth', 'Sign in to use Ask the book.');
  }
  const token = session.access_token;
  const sessionId = deviceSessionId(token, owner);
  function verify() {
    identity.verify();
    const saved = readDeviceSession();
    if ((identity.started || saved) && (saved?.ownerId !== owner || saved.sessionId !== sessionId)) {
      throw new LemmaError('auth', 'The signed-in account changed.');
    }
  }
  verify();
  const db = createClient(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => token,
    global: { fetch: (input, init) => { verify(); return fetch(input, init); } },
  });
  function data<T>(response: { data: unknown; error: { message: string; code?: string } | null }): T {
    verify();
    if (response.error) {
      const { code = '', message } = response.error;
      if (code === '42501' || code === 'PGRST301') throw new LemmaError('auth', message);
      if (code === 'P0002') throw new LemmaError('not_found', message);
      if (code === '23505' || code === '40001') throw new LemmaError('conflict', message);
      if (/^(22|23)/.test(code)) throw new LemmaError('invalid', message);
      throw new LemmaError('server', message);
    }
    return response.data as T;
  }
  return { db, data };
}

const TURN_FIELDS = 'id,source_id,section_id,version,layer,anchor,question,state,answer,answer_refs,figure_id,check_id,requested_at,passage_text';

export async function readCitationPages(owner: string, book: string, signal: AbortSignal) {
  const {db, data} = await clientFor(owner);
  const pages: CitationPage[] = [];
  const batch = 250;
  for (let offset = 0; ; offset += batch) {
    const rows = data<CitationPage[]>(await db.from('source_pages').select('page,label,body').eq('user_id', owner)
      .eq('source_id', book).order('page').range(offset, offset + batch - 1).abortSignal(signal));
    pages.push(...rows);
    if (rows.length < batch) return pages;
  }
}

export async function readThread(owner: string, book: string, section: string, signal: AbortSignal) {
  const { db, data } = await clientFor(owner);
  const turns: PassageTurn[] = [];
  const batch = 250;
  for (let offset = 0; ; offset += batch) {
    const rows = data<PassageTurn[]>(await db.from('reader_turns').select(TURN_FIELDS)
      .eq('user_id', owner).eq('source_id', book).eq('section_id', section)
      .order('requested_at').order('id').range(offset, offset + batch - 1).abortSignal(signal));
    turns.push(...rows);
    if (rows.length < batch) break;
  }
  return turns;
}

export async function readAttachment(owner: string, book: string, section: string, figureId: string | null, checkId: string | null, signal: AbortSignal) {
  const { db, data } = await clientFor(owner);
  const [figure, check] = await Promise.all([
    figureId ? db.from('reader_figures').select('id,spec,caption').eq('user_id', owner).eq('source_id', book)
      .eq('section_id', section).eq('id', figureId).abortSignal(signal).maybeSingle().then(data<Pick<ReaderFigure, 'id' | 'spec' | 'caption'> | null>) : null,
    checkId ? db.from('reader_checks').select('id,source_id,section_id,plan_id,block_id,version,questions')
      .eq('user_id', owner).eq('source_id', book).eq('section_id', section).eq('id', checkId)
      .abortSignal(signal).maybeSingle().then(data<ReaderCheck | null>) : null,
  ]);
  return { figure, check };
}

export async function readCheckAnswers(owner: string, book: string, check: string, signal: AbortSignal) {
  const { db, data } = await clientFor(owner);
  return data<ReaderCheckAnswer[]>(await db.from('reader_check_answers').select('id,source_id,version,check_id,question_id,answer')
    .eq('user_id', owner).eq('source_id', book).eq('check_id', check).abortSignal(signal));
}

export async function writeReaderCommand(owner: string, command: ReaderCommand) {
  const { db, data } = await clientFor(owner);
  return data<ReaderReceipt>(await db.rpc('reader_command', { p: { ...command, schemaVersion: 1 } }));
}

export async function undoReadAlong(owner: string, action: number) {
  const { db, data } = await clientFor(owner);
  data(await db.rpc('undo_action', { p_user: owner, p_no: action }));
}

export async function askTurn(owner: string, command: AskCommand, intent: AskIntent): Promise<number> {
  const { db, data } = await clientFor(owner);
  const result = data<ReaderReceipt>(await db.rpc('reader_handoff_ask', { p: { schemaVersion: 1, ...command }, p_intent: intent }));
  if (result.status !== 'ok' || !result.changed[0]) throw new LemmaError('conflict', 'This question could not be added.');
  return result.changed[0].version;
}

export async function handoffCommand(owner: string, command: HandoffCommand, book: string, signal?: AbortSignal): Promise<Handoff> {
  const { db, data } = await clientFor(owner);
  const request = db.rpc('reader_handoff_command', { p: command });
  if (signal) request.abortSignal(signal);
  const result = data<Handoff | null>(await request);
  if (!result?.id || result.sourceId !== book || (command.operation !== 'start' && result.id !== command.id)) {
    throw new LemmaError('conflict', 'The sharing session could not be opened.');
  }
  return result;
}

export async function readActivity(owner: string, book: string, startedAt: string, expiresAt: string, signal: AbortSignal) {
  const { db, data } = await clientFor(owner);
  return data<ActivityRow[]>(await db.from('action_changes').select([
    'action_no', 'table_name', 'op', 'section:new->>section_id', 'previous_section:old->>section_id',
    'handoff:new->>handoff_id', 'layer:new->>layer', 'cleared:new->>cleared', 'turn_state:new->>state', 'page:new->anchor->>page',
    'actions!inner(created_at,reader_handoff_id)',
  ].join(',')).eq('actions.user_id', owner).eq('actions.source', 'claude').eq('actions.tool', 'study')
    .gte('actions.created_at', startedAt).lt('actions.created_at', expiresAt).is('actions.undone_by', null).is('actions.undoes', null)
    .in('table_name', ['reader_layers', 'reader_turns', 'reader_figures', 'reader_checks', 'reader_plans'])
    .or(`new->>source_id.eq.${book},old->>source_id.eq.${book}`)
    .order('action_no', { ascending: false }).order('seq').limit(60).abortSignal(signal));
}

export async function connectorReaderAllowed(owner: string) {
  const { db, data } = await clientFor(owner);
  const row = data<{ flags: Record<string, boolean> }>(await db.from('settings').select('flags').eq('user_id', owner).single());
  return row.flags?.reader === true;
}

/** Called only by the account owner's explicit opt-in in the sharing dialog. */
export async function enableConnectorReader(owner: string) {
  const { db, data } = await clientFor(owner);
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = data<{ flags: Record<string, boolean> }>(await db.from('settings').select('flags').eq('user_id', owner).single());
    if (row.flags.reader === true) return;
    const saved = data<{ flags: Record<string, boolean> } | null>(await db.from('settings').update({ flags: { ...row.flags, reader: true } })
      .eq('user_id', owner).eq('flags', JSON.stringify(row.flags)).select('flags').maybeSingle());
    if (saved?.flags.reader === true) return;
  }
  throw new LemmaError('conflict', 'Your settings changed. Try enabling Reader access again.');
}
