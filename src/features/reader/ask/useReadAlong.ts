import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { authOwner, authSignedOut } from '../../../data/authBoundary';
import { LemmaError } from '../../../data/api';
import { refreshClaudePreparation } from '../library/claudePreparation';
import { POLL_MS, readAlongLink } from './model';
import { connectorReaderAllowed, enableConnectorReader, handoffCommand, readActivity, undoReadAlong, type ActivityRow, type Handoff } from './readerApi';

const HANDOFF_WINDOW_MS = 600_000;
type SavedHandoff = { operationId: string; start?: { id: string; at: string } };
const storageKey = (owner: string, book: string) => `lemma.readerHandoff.${owner}.${book}`;

function restore(owner: string, book: string): SavedHandoff | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey(owner, book)) ?? 'null') as SavedHandoff | null;
    return value?.operationId ? value : null;
  } catch { return null; }
}

function popup() {
  const tab = window.open('about:blank', '_blank');
  if (tab) tab.opener = null;
  return tab;
}

const active = (state?: Handoff['state']) => state === 'listening' || state === 'waiting';
const handoffMissing = (error: unknown) => error instanceof LemmaError && error.code === 'auth' && error.message === 'Reader handoff unavailable';

export function useReadAlong(owner: string, book: string) {
  const client = useQueryClient();
  const [saved, setSaved] = useState(() => restore(owner, book));
  const [code, setCode] = useState<string>();
  const [busy, setBusy] = useState<'start' | 'stop' | 'chat' | null>(null);
  const [error, setError] = useState('');
  const [needsEnable, setNeedsEnable] = useState(false);
  const [undoing, setUndoing] = useState<number>();
  const mounted = useRef(false);
  const chat = useRef<Window | null>(null);
  const pending = useRef(false);
  const stopOperation = useRef<{ id: string; operationId: string } | null>(null);
  const start = saved?.start;
  const handoffKey = ['reader-handoff', owner, book, start?.id];
  const status = useQuery({
    queryKey: handoffKey, enabled: !!start,
    queryFn: ({ signal }) => handoffCommand(owner, { operation: 'status', id: start!.id }, book, signal),
    refetchInterval: query => !handoffMissing(query.state.error) && (!query.state.data || active(query.state.data.state)) ? POLL_MS : false,
  });
  const missing = handoffMissing(status.error);
  // Expiration is decided by the server. Keep Stop available while it reports the grant active.
  const phase = missing ? 'stopped' : status.data?.state;
  const activityKey = ['reader-handoff-writes', owner, book, start?.id];
  const activity = useQuery({
    queryKey: activityKey, enabled: !!start && phase === 'listening',
    queryFn: async ({ signal }) => {
      const rows = await readActivity(owner, book, start!.at, status.data!.expiresAt, signal);
      // A newer handoff can revoke this one while the journal is being read.
      // Keep the last verified snapshot if that happened.
      const confirmed = await handoffCommand(owner, { operation: 'status', id: start!.id }, book, signal);
      if (confirmed.state === 'listening') return rows;
      client.setQueryData(handoffKey, confirmed);
      return client.getQueryData<ActivityRow[]>(activityKey) ?? [];
    },
    refetchInterval: phase === 'listening' ? POLL_MS : false,
  });
  const change = activity.data?.map(row => `${row.action_no}/${row.table_name}`).join(',');

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (change === undefined) return;
    void client.invalidateQueries({ queryKey: ['reader-book', owner, book, 'section'] });
    void refreshClaudePreparation(client);
  }, [book, change, client, owner]);

  function save(value: SavedHandoff) {
    try { sessionStorage.setItem(storageKey(owner, book), JSON.stringify(value)); } catch { /* Optional recovery on reload. */ }
    if (mounted.current) setSaved(value);
  }

  const current = () => !authSignedOut() && (authOwner() === null || authOwner() === owner);

  function focusChat() {
    if (!chat.current || chat.current.closed) return false;
    chat.current.focus();
    return true;
  }

  async function open(recover = false, enable = false) {
    if (pending.current) return;
    if (recover && focusChat()) return;
    const tab = popup();
    if (recover && code) {
      if (tab) { tab.location.replace(readAlongLink(code)); chat.current = tab; }
      return;
    }
    pending.current = true;
    setBusy(recover ? 'chat' : 'start');
    setError('');
    const operationId = saved && (!start || recover) ? saved.operationId : crypto.randomUUID();
    if (!recover) save({ operationId });
    try {
      if (enable) {
        await enableConnectorReader(owner);
        if (mounted.current) setNeedsEnable(false);
      }
      const session = await handoffCommand(owner, { operation: 'start', sourceId: book, operationId }, book);
      if (!current()) { tab?.close(); return; }
      const at = Date.parse(session.expiresAt) - HANDOFF_WINDOW_MS;
      if (!recover) {
        client.setQueryData(['reader-handoff', owner, book, session.id], session);
        save({ operationId, start: { id: session.id, at: new Date(at).toISOString() } });
      }
      if (!session.code || !active(session.state)) {
        tab?.close();
        if (mounted.current) setError('Sharing has ended. Start a new session to open Claude.');
        void status.refetch();
        return;
      }
      if (mounted.current) setCode(session.code);
      if (tab) { tab.location.replace(readAlongLink(session.code)); chat.current = tab; }
    } catch (failure) {
      tab?.close();
      const flagDenied = !recover && failure instanceof LemmaError && failure.code === 'auth' && failure.message === 'Reader unavailable' &&
        await connectorReaderAllowed(owner).then(allowed => !allowed, () => false);
      if (mounted.current) {
        if (flagDenied) setNeedsEnable(true);
        else setError(failure instanceof Error ? failure.message : 'Could not start sharing. Try again.');
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  async function stop() {
    if (!start || pending.current) return;
    pending.current = true;
    setBusy('stop');
    setError('');
    const operation = stopOperation.current?.id === start.id ? stopOperation.current : { id: start.id, operationId: crypto.randomUUID() };
    stopOperation.current = operation;
    try {
      const stopped = await handoffCommand(owner, { operation: 'stop', ...operation }, book);
      await Promise.all([
        client.cancelQueries({ queryKey: handoffKey, exact: true }),
        client.cancelQueries({ queryKey: activityKey, exact: true }),
      ]);
      client.setQueryData(handoffKey, stopped);
      if (mounted.current) setCode(undefined);
      void refreshClaudePreparation(client);
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : 'Could not stop sharing. Try again.');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  async function undo(action: number) {
    setUndoing(action);
    setError('');
    try {
      await undoReadAlong(owner, action);
      await client.cancelQueries({ queryKey: activityKey, exact: true });
      client.setQueryData<ActivityRow[]>(activityKey, rows => rows?.filter(row => row.action_no !== action));
      await Promise.all([
        client.invalidateQueries({ queryKey: activityKey }),
        client.invalidateQueries({ queryKey: ['reader-thread', owner, book] }),
        client.invalidateQueries({ queryKey: ['reader-book', owner, book, 'section'] }),
        refreshClaudePreparation(client),
      ]);
    } catch {
      if (mounted.current) setError('Could not undo this write. It may have changed since Claude wrote it.');
    } finally {
      if (mounted.current) setUndoing(undefined);
    }
  }

  return {
    start: () => open(), enableAndStart: () => open(false, true), openChat: () => open(true), focusChat, stop, undo, undoing, busy, error, needsEnable,
    handoff: status.data, phase, code, restoring: !!start && status.isPending,
    refreshError: status.isError && !missing, retry: () => { void status.refetch(); },
    attached: phase === 'listening' && !status.isError && busy !== 'stop',
    canStart: !start || phase === 'expired' || phase === 'stopped',
    canStop: !!start && phase !== 'stopped' && phase !== 'expired',
    activity: activity.data ?? [], activityError: activity.isError,
    chatUrl: code && active(phase) ? readAlongLink(code) : undefined,
  };
}

export type ReadAlong = ReturnType<typeof useReadAlong>;
