import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import './components.css';

const defaultDurationMs = 5_000;

export interface SnackbarMessage {
  message: string;
  action?: {label: string; onClick: () => void};
  durationMs?: number;
}

type Notice = SnackbarMessage & {id: number};
type DismissNotice = (id?: number) => boolean;

interface SnackbarControls {
  show: (message: SnackbarMessage) => () => boolean;
  dismiss: () => void;
}

const SnackbarContext = createContext<SnackbarControls | null>(null);

export function SnackbarProvider({children, enabled = true}: {children: ReactNode; enabled?: boolean}) {
  const parent = useContext(SnackbarContext);
  const [notice, setNotice] = useState<Notice | null>(null);
  const sequence = useRef(0);
  const current = useRef<Notice | null>(null);
  const dismissNotice = useCallback<DismissNotice>((id) => {
    if (!current.current || (id !== undefined && id !== current.current.id)) return false;
    current.current = null;
    setNotice(null);
    return true;
  }, []);
  const show = useCallback((message: SnackbarMessage) => {
    if (!enabled) return () => false;
    const next = {...message, id: ++sequence.current};
    current.current = next;
    setNotice(next);
    return () => dismissNotice(next.id);
  }, [dismissNotice, enabled]);
  const controls = useMemo(() => ({show, dismiss: () => {dismissNotice();}}), [dismissNotice, show]);

  useEffect(() => {
    if (!enabled) dismissNotice();
  }, [dismissNotice, enabled]);

  return <SnackbarContext.Provider value={parent ?? controls}>
    {children}
    {enabled && !parent && <Snackbar notice={notice} dismissNotice={dismissNotice} />}
  </SnackbarContext.Provider>;
}

export function useSnackbar() {
  const context = useContext(SnackbarContext);
  if (!context) throw new Error('useSnackbar requires a SnackbarProvider');
  return context;
}

function Snackbar({notice, dismissNotice}: {notice: Notice | null; dismissNotice: DismissNotice}) {
  const viewport = useRef<HTMLDivElement>(null);
  const clock = useRef<{id: number; remaining: number} | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!notice) return;
    if (clock.current?.id !== notice.id) clock.current = {id: notice.id, remaining: notice.durationMs ?? defaultDurationMs};
    const surface = viewport.current;
    if (hovered || (focused && surface?.contains(surface.ownerDocument.activeElement))) return;
    const running = clock.current;
    const start = performance.now();
    const timeout = window.setTimeout(() => dismissNotice(notice.id), running.remaining);
    return () => {
      window.clearTimeout(timeout);
      running.remaining = Math.max(0, running.remaining - (performance.now() - start));
    };
  }, [dismissNotice, focused, hovered, notice]);

  return <div ref={viewport} className="v8-snackbar" data-v8-visible={!!notice || undefined}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    }}>
    <div className="v8-snackbar-message" role="status" aria-live="polite" aria-atomic="true">{notice?.message}</div>
    {notice?.action && <button type="button" className="v8-control v8-action-button" onClick={() => {
      if (dismissNotice(notice.id)) notice.action?.onClick();
    }}>{notice.action.label}</button>}
  </div>;
}

export interface UndoOperation {
  message: string;
  apply: () => void | Promise<void>;
  revert: () => void | Promise<void>;
  onError?: (error: unknown) => void;
}

/** Apply immediately. Wait for any pending write before reverting it once. */
export function useUndo() {
  const snackbar = useContext(SnackbarContext);
  return useCallback(({message, apply, revert, onError}: UndoOperation) => {
    if (!snackbar) throw new Error('useUndo requires a SnackbarProvider');
    const {show} = snackbar;
    const failed = (error: unknown) => {
      if (onError) onError(error);
      else show({message: 'Could not complete the action'});
    };
    const undo = () => {
      try {
        void Promise.resolve(revert()).catch(failed);
      } catch (error) {
        failed(error);
      }
    };
    let applying: void | Promise<void>;
    try {
      applying = apply();
    } catch (error) {
      failed(error);
      return;
    }
    const cancel = show({message, action: {label: 'Undo', onClick: () => {
      if (applying) void applying.then(undo, () => {});
      else undo();
    }}});
    void applying?.catch(error => {
      if (cancel()) failed(error);
      else onError?.(error);
    });
  }, [snackbar]);
}
