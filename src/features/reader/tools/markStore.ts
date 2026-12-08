import {createClient} from '@supabase/supabase-js';
import {LemmaError} from '../../../data/api';
import {authGeneration, authOwner, authSignedOut} from '../../../data/authBoundary';
import {deviceSessionId, readDeviceSession} from '../../../data/deviceSession';
import {supabasePublishableKey, supabaseUrl} from '../../../data/env';
import {liveClient} from '../../../data/live/client';
import type {Database} from '../../../data/live/database.types';
import {reader, type ReaderCommand, type ReaderMark} from '../../../data/reader';
import {highlightProposal} from './markProposal';

export type MarkCommand = Extract<ReaderCommand, {resource: 'reader_marks'}>;

export function marksOwner() {
  return authSignedOut() ? null : authOwner() ?? readDeviceSession()?.ownerId ?? null;
}

function markAccount(owner: string) {
  const device = readDeviceSession(), generation = authGeneration();
  function verify() {
    const current = authGeneration(), currentDevice = readDeviceSession();
    const restored = generation === 0 && current === 1 && authOwner() === owner;
    if (marksOwner() !== owner || (current !== generation && !restored) ||
        (currentDevice && currentDevice.ownerId !== owner) ||
        (device && currentDevice?.sessionId !== device.sessionId)) {
      throw new LemmaError('auth', 'The signed-in account changed.');
    }
  }
  verify();
  return {device, verify};
}

export async function listBookMarks(owner: string, source: string, signal: AbortSignal) {
  const {verify} = markAccount(owner);
  const rows: ReaderMark[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    signal.throwIfAborted();
    verify();
    const result = await reader.listMarks(source, {offset, limit: 250});
    verify();
    rows.push(...result.rows);
    offset = result.nextOffset;
  }
  signal.throwIfAborted();
  return rows;
}

async function commitReaderMark(owner: string, command: MarkCommand) {
  const {verify} = markAccount(owner);
  const receipt = await reader.command(command).catch(error => {
    verify();
    if (!(error instanceof LemmaError) || error.code !== 'server' || !navigator.onLine) throw error;
    return reader.command(command);
  });
  verify();
  if (receipt.status === 'conflict') throw new LemmaError('conflict', 'This mark changed. Refresh it before saving.');
  const changed = receipt.changed[0];
  if (!changed || receipt.actionNo <= 0) throw new LemmaError('server', 'The reader did not confirm the mark.');
  return {changed, actionNo: receipt.actionNo, verify};
}

export async function saveReaderMark(owner: string, command: MarkCommand) {
  return (await commitReaderMark(owner, command)).changed;
}

export async function deleteReaderMark(owner: string, command: Extract<MarkCommand, {operation: 'delete'}>) {
  const {actionNo, verify} = await commitReaderMark(owner, command);
  return async () => {
    verify();
    const receipt = await reader.undo(actionNo);
    verify();
    if (receipt.undone !== actionNo || receipt.changes < 1) throw new LemmaError('server', 'The reader did not restore the mark.');
  };
}

/** A pending card proposal uses the same owner policy, journal and approval path as other Inbox cards. */
export async function proposeHighlightCard(owner: string, mark: ReaderMark, sectionTitle: string, id: string, page = mark.anchor.page) {
  const {verify, device} = markAccount(owner);
  const {data: {session}, error: authError} = await liveClient().auth.getSession();
  verify();
  if (authError || !session || session.user.id !== owner || !supabaseUrl || !supabasePublishableKey) {
    throw new LemmaError('auth', 'Sign in to make a card proposal.');
  }
  const token = session.access_token;
  const tokenSession = deviceSessionId(token, owner);
  const checkSession = () => {
    verify();
    const current = readDeviceSession();
    if ((device || current) && (!current || current.ownerId !== owner || current.sessionId !== tokenSession)) {
      throw new LemmaError('auth', 'The signed-in account changed.');
    }
  };
  checkSession();
  const db = createClient<Database>(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => token,
    global: {fetch: (input, init) => {
      checkSession();
      return fetch(input, init);
    }},
  });
  const source = await db.from('sources').select('short,project_id').eq('user_id', owner).eq('id', mark.source_id).maybeSingle();
  checkSession();
  if (source.error || !source.data) throw new LemmaError('server', 'The book source is unavailable.');
  const result = await db.from('proposals').upsert({
    id, user_id: owner, project_id: source.data.project_id,
    kind: 'card', status: 'pending', origin: 'other', reason: 'Made from a reader highlight.',
    payload: highlightProposal(mark, sectionTitle, source.data.short, page),
  }, {onConflict: 'id', ignoreDuplicates: true});
  checkSession();
  if (result.error) throw new LemmaError('server', result.error.message);
  const found = await db.from('proposals').select('id').eq('user_id', owner).eq('id', id).maybeSingle();
  checkSession();
  if (found.error || !found.data) throw new LemmaError('server', 'The Inbox did not confirm the card proposal.');
  return found.data.id;
}
