import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {subscribeLayers, topLayerElement} from '../v7/layers';
import './components.css';

const defaultDurationMs = 5_000;

export interface SnackbarMessage {
  message: string;
  action?: {label: string; onClick: () => void};
  secondaryAction?: {label: string; onClick: () => void};
  durationMs?: number;
  withinModal?: boolean;
}

type Notice = SnackbarMessage & {id: number; theme?: string};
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
    const theme = document.activeElement?.closest<HTMLElement>('[data-v8-theme]')?.dataset.v8Theme;
    const next = {...message, id: ++sequence.current, theme};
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
  // A native modal makes controls outside its DOM inert.
  const modal = useSyncExternalStore(subscribeLayers, () => notice?.withinModal
    ? topLayerElement()?.closest<HTMLDialogElement>('dialog[open]') ?? null : null, () => null);

  useEffect(() => {
    setHovered(false);
    setFocused(false);
  }, [modal]);

  useEffect(() => {
    if (!notice) {
      if (hovered) setHovered(false);
      if (focused) setFocused(false);
      return;
    }
    if (clock.current?.id !== notice.id) {
      const duration = notice.durationMs;
      const remaining = duration !== undefined && Number.isFinite(duration) ? Math.max(0, duration) : defaultDurationMs;
      clock.current = {id: notice.id, remaining};
    }
    const surface = viewport.current;
    const focusWithin = surface?.contains(surface.ownerDocument.activeElement);
    if (focused && !focusWithin) setFocused(false);
    if (hovered || focusWithin) return;
    const running = clock.current;
    const start = performance.now();
    const timeout = window.setTimeout(() => dismissNotice(notice.id), running.remaining);
    return () => {
      window.clearTimeout(timeout);
      running.remaining = Math.max(0, running.remaining - (performance.now() - start));
    };
  }, [dismissNotice, focused, hovered, notice]);

  const content = <div ref={viewport} className="v8-snackbar" data-v8-visible={!!notice || undefined} data-v8-theme={notice?.theme}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    }}>
    <div className="v8-snackbar-message" role="status" aria-live="polite" aria-atomic="true">{notice?.message}</div>
    {notice?.action && <button type="button" className="v8-control v8-action-button" onClick={() => {
      if (dismissNotice(notice.id)) notice.action?.onClick();
    }}>{notice.action.label}</button>}
    {notice?.secondaryAction && <button type="button" className="v8-control v8-action-button" onClick={() => {
      if (dismissNotice(notice.id)) notice.secondaryAction?.onClick();
    }}>{notice.secondaryAction.label}</button>}
  </div>;
  return modal ? createPortal(content, modal) : content;
}

export interface UndoOperation {
  message: string;
  apply: () => void | Promise<void>;
  revert: () => void | Promise<void>;
  onError?: (error: unknown) => void;
  withinModal?: boolean;
  secondaryAction?: SnackbarMessage['secondaryAction'];
  /** Dismiss only this operation's notice when its editing context changes. */
  onShow?: (dismiss: () => boolean) => void;
}

/** Apply immediately. Wait for any pending write before reverting it once. */
export function useUndo() {
  const snackbar = useContext(SnackbarContext);
  return useCallback(({message, apply, revert, onError, withinModal, secondaryAction, onShow}: UndoOperation) => {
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
    const cancel = show({message, withinModal, secondaryAction: secondaryAction && {label: secondaryAction.label, onClick: () => {
      if (applying) void applying.then(secondaryAction.onClick, () => {});
      else secondaryAction.onClick();
    }}, action: {label: 'Undo', onClick: () => {
      if (applying) void applying.then(undo, () => {});
      else undo();
    }}});
    onShow?.(cancel);
    void applying?.catch(error => {
      if (cancel()) failed(error);
      else onError?.(error);
    });
  }, [snackbar]);
}
