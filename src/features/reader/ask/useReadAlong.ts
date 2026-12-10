import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { authOwner, authSignedOut } from '../../../data/authBoundary';
import { LemmaError } from '../../../data/api';
import { refreshClaudePreparation } from '../library/claudePreparation';
import { POLL_MS, readAlongLink } from './model';
import { connectorReaderAllowed, enableConnectorReader, handoffCommand, readActivity, undoReadAlong, type ActivityRow, type Handoff } from './readerApi';

const HANDOFF_WINDOW_MS = 600_000;
const HANDOFF_CHANGED = 'lemma:reader-handoff-changed';
type SavedHandoff = { operationId: string; previousOperationId?: string; start?: { id: string; at: string; expiresAt?: string } };
const storageKey = (owner: string, book: string) => `lemma.readerHandoff.${owner}.${book}`;

function restore(key: string, shared = false): SavedHandoff | null {
  try {
    const value = JSON.parse((shared ? localStorage : sessionStorage).getItem(key) ?? 'null') as SavedHandoff | null;
    if (typeof value?.operationId !== 'string') return null;
    const start = value.start;
    return !start || (typeof start.id === 'string' && typeof start.at === 'string' &&
      (start.expiresAt === undefined || typeof start.expiresAt === 'string')) ? value : null;
  } catch { return null; }
}

function newerHandoff(candidate: SavedHandoff | null, current: SavedHandoff | null) {
  if (!candidate?.start) return current ?? candidate;
  if (!current?.start) return candidate;
  const order = candidate.start.at.localeCompare(current.start.at) ||
    (candidate.start.expiresAt ?? '').localeCompare(current.start.expiresAt ?? '');
  return order >= 0 ? candidate : current;
}

function restoredHandoff(shared: SavedHandoff | null, tab: SavedHandoff | null) {
  // Retry the pending start while the browser still knows only the grant it was replacing.
  if (tab && !tab.start && shared?.operationId === tab.previousOperationId) return tab;
  return newerHandoff(shared, tab);
}

function sharedHandoff(key: string) {
  let latest: SavedHandoff | null = null;
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const entry = localStorage.key(index);
      if (!entry?.startsWith(key + '.')) continue;
      const value = restore(entry, true);
      if (value?.start) latest = newerHandoff(value, latest);
    }
  } catch { /* The open tab can still keep its own copy. */ }
  return latest;
}

function rememberHandoff(key: string, value: SavedHandoff) {
  const shared = sharedHandoff(key);
  if (!value.start || newerHandoff(shared, value) === shared) return shared ?? value;
  // The owner can recover the grant from a new tab using only its app receipt and ID.
  // Separate entries also keep a slow response from overwriting a newer grant in another tab.
  try {
    localStorage.setItem(`${key}.${value.operationId}`, JSON.stringify(value));
    if (shared) localStorage.removeItem(`${key}.${shared.operationId}`);
    window.dispatchEvent(new Event(HANDOFF_CHANGED));
  } catch { /* Fall back to the open tab's copy. */ }
  return newerHandoff(sharedHandoff(key), value) ?? value;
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
  const key = storageKey(owner, book);
  const [saved, setSaved] = useState(() => restoredHandoff(sharedHandoff(key), restore(key)));
  const [chatCode, setChatCode] = useState<{ id: string; value: string }>();
  const [busy, setBusy] = useState<'start' | 'stop' | 'chat' | null>(null);
  const [error, setError] = useState('');
  const [deniedStart, setDeniedStart] = useState<string>();
  const needsEnable = !!deniedStart && deniedStart === saved?.operationId && !saved.start;
  const [undoing, setUndoing] = useState<number>();
  const mounted = useRef(false);
  const chat = useRef<{ id: string; tab: Window } | null>(null);
  const pending = useRef(false);
  const stopOperation = useRef<{ id: string; operationId: string } | null>(null);
  const start = saved?.start;
  const code = chatCode?.id === start?.id ? chatCode?.value : undefined;
  const handoffKey = ['reader-handoff', owner, book, start?.id];
  const status = useQuery({
    queryKey: handoffKey, enabled: !!start,
    queryFn: ({ signal }) => handoffCommand(owner, { operation: 'status', id: start!.id }, book, signal),
    refetchInterval: query => !handoffMissing(query.state.error) && (!query.state.data || active(query.state.data.state)) ? POLL_MS : false,
  });
  const missing = handoffMissing(status.error);
  // Expiration is decided by the server. Keep Stop available while it reports the grant active.
  const phase = missing ? 'stopped' : status.data?.state;
  const terminal = phase === 'stopped' || phase === 'expired';
  const until = status.data?.activityUntil ?? (phase === 'stopped' ? undefined : status.data?.expiresAt);
  const activityKey = ['reader-handoff-writes', owner, book, start?.id, terminal, until];
  const activity = useQuery({
    queryKey: activityKey, enabled: !!start && !missing && !!until && (phase === 'listening' || terminal),
    queryFn: async ({ signal }) => {
      const rows = await readActivity(owner, book, status.data!.activityFrom ?? start!.at, until!, signal);
      if (terminal) return rows;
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

  useEffect(() => {
    mounted.current = true;
    function refresh() {
      const shared = sharedHandoff(key);
      if (shared?.start) setSaved(previous => previous?.start && previous.operationId === shared.operationId
        ? previous : restoredHandoff(shared, previous));
    }
    function storageChanged(event: StorageEvent) { if (event.key?.startsWith(key + '.')) refresh(); }
    window.addEventListener('storage', storageChanged);
    window.addEventListener(HANDOFF_CHANGED, refresh);
    const tab = restore(key);
    if (tab?.start) rememberHandoff(key, tab);
    refresh();
    return () => {
      mounted.current = false;
      window.removeEventListener('storage', storageChanged);
      window.removeEventListener(HANDOFF_CHANGED, refresh);
    };
  }, [key]);
  useEffect(() => {
    if (change === undefined) return;
    void client.invalidateQueries({ queryKey: ['reader-book', owner, book, 'section'] });
    void refreshClaudePreparation(client);
  }, [book, change, client, owner]);

  function save(value: SavedHandoff) {
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Optional recovery on reload. */ }
    const latest = value.start ? rememberHandoff(key, value) : value;
    if (mounted.current) setSaved(latest);
    return latest;
  }

  const current = () => !authSignedOut() && (authOwner() === null || authOwner() === owner);

  function focusChat() {
    const openTab = chat.current;
    if (!openTab || openTab.id !== start?.id || openTab.tab.closed) return false;
    openTab.tab.focus();
    return true;
  }

  async function open(recover = false, enable = false) {
    if (pending.current) return;
    if (recover && focusChat()) return;
    const latest = restoredHandoff(sharedHandoff(key), saved);
    if (!recover && latest?.start && latest.start.id !== start?.id) {
      setSaved(latest);
      return;
    }
    const tab = popup();
    if (recover && code && start) {
      if (tab) { tab.location.replace(readAlongLink(code)); chat.current = { id: start.id, tab }; }
      return;
    }
    pending.current = true;
    setBusy(recover ? 'chat' : 'start');
    setError('');
    const operationId = saved && (!start || recover) ? saved.operationId : crypto.randomUUID();
    if (!recover) save({ operationId, previousOperationId: start ? saved?.operationId : saved?.previousOperationId });
    try {
      if (enable) {
        await enableConnectorReader(owner);
        if (mounted.current) setDeniedStart(undefined);
      }
      const session = await handoffCommand(owner, { operation: 'start', sourceId: book, operationId }, book);
      if (!current()) { tab?.close(); return; }
      const at = Date.parse(session.expiresAt) - HANDOFF_WINDOW_MS;
      if (!recover) {
        client.setQueryData(['reader-handoff', owner, book, session.id], session);
        const remembered = save({ operationId, start: { id: session.id, at: new Date(at).toISOString(), expiresAt: session.expiresAt } });
        if (remembered.start?.id !== session.id) { tab?.close(); return; }
      }
      if (!session.code || !active(session.state)) {
        tab?.close();
        if (mounted.current) setError('Sharing has ended. Start a new session to open Claude.');
        void status.refetch();
        return;
      }
      if (mounted.current) setChatCode({ id: session.id, value: session.code });
      if (tab) { tab.location.replace(readAlongLink(session.code)); chat.current = { id: session.id, tab }; }
    } catch (failure) {
      tab?.close();
      const flagDenied = !recover && failure instanceof LemmaError && failure.code === 'auth' && failure.message === 'Reader unavailable' &&
        await connectorReaderAllowed(owner).then(allowed => !allowed, () => false);
      if (mounted.current) {
        if (flagDenied) setDeniedStart(operationId);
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
      // A Stop receipt saved before journal bounds existed needs a fresh status.
      if (!stopped.activityUntil) void status.refetch();
      if (mounted.current) setChatCode(previous => previous?.id === start.id ? undefined : previous);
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
    activity: activity.data ?? [], activityLoading: activity.isLoading, activityError: activity.isError,
    chatUrl: code && active(phase) ? readAlongLink(code) : undefined,
  };
}

export type ReadAlong = ReturnType<typeof useReadAlong>;
