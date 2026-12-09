import {createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {PictureInPicture2} from 'lucide-react';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {canPopOut, openPopOut, popOutEnabled, watchOpenBeside} from './browser';
import {preparePopOutDocument} from './appearance';
import {trackFloatingWindow, type FloatingView} from './floatingWindow';
import './popout.css';

type Controls = {button: ReactNode; floating: boolean};
type Props = {title: FloatingView; children: (controls: Controls) => ReactNode};
const PopupContext = createContext<{window: Window; popIn: () => void} | null>(null);

export function usePopOutWindow() {
  return useContext(PopupContext)?.window ?? window;
}

export function usePopIn() {
  return useContext(PopupContext)?.popIn;
}

/** The same portal container carries the view between documents without mounting another app or losing drafts. */
export function PopOutSurface({title, children}: Props) {
  useSurfaceBeta();
  const enabled = popOutEnabled() && canPopOut(window);
  // Keep the same portal for the visit if the feature is disabled while the view is open.
  const [host] = useState(() => enabled ? document.createElement('div') : null);
  return host ? <Surface title={title} enabled={enabled} host={host}>{children}</Surface>
    : children({button: null, floating: false});
}

/** Adopting a dialog between documents drops it from the old native top layer. */
function returnToSlot(host: HTMLElement, slot: HTMLElement | null) {
  if (!slot) return false;
  const dialogs = Array.from(host.querySelectorAll<HTMLDialogElement>('dialog[open]'));
  for (const dialog of dialogs) dialog.close?.();
  slot.append(host);
  for (const dialog of dialogs) {
    try {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.open = true;
    } catch {
      // The opener may itself be leaving and unable to activate a native dialog.
      dialog.open = true;
    }
  }
  return dialogs.length > 0;
}

type OpenWindow = {close: (returnView: boolean, focus?: boolean, closeWindow?: boolean) => void};

function Surface({title, children, enabled, host}: Props & {enabled: boolean; host: HTMLDivElement}) {
  const inline = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const popupButton = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const pending = useRef(false);
  const active = useRef<OpenWindow | null>(null);
  const focusTrigger = useRef(false);
  const [popup, setPopup] = useState<Window | null>(null);
  const [opening, setOpening] = useState(false);
  const [blocked, setBlocked] = useState(false);

  useLayoutEffect(() => {
    host.className = 'lemma-popout-content';
    inline.current?.append(host);
    return () => {
      request.current++;
      active.current?.close(false);
      host.remove();
    };
  }, [host]);

  useLayoutEffect(() => {
    if (enabled) return;
    request.current++;
    pending.current = false;
    setOpening(false);
    setBlocked(false);
    active.current?.close(true);
  }, [enabled]);

  useLayoutEffect(() => {
    if (popup) popupButton.current?.focus({preventScroll: true});
    else if (focusTrigger.current) {
      focusTrigger.current = false;
      trigger.current?.focus({preventScroll: true});
    }
  }, [popup]);

  async function launch() {
    if (!enabled || pending.current || active.current) return;
    const attempt = ++request.current;
    pending.current = true;
    setBlocked(false);
    setOpening(true);
    const child = await openPopOut(window);
    if (attempt !== request.current) {child?.close(); return;}
    pending.current = false;
    setOpening(false);
    if (!child || child.closed) {setBlocked(true); return;}

    try {
      const doc = child.document;
      const frame = doc.createElement('div');
      frame.className = 'lemma-popout-window';
      frame.dataset.view = title;
      const reader = title === 'Reader Ask' || title === 'Note';
      if (reader) frame.classList.add('reader-frame');
      const stopAppearance = preparePopOutDocument(document, doc, title);
      const stopLinks = reader ? watchOpenBeside(doc, window) : undefined;
      doc.body.append(frame);
      const stopTracking = trackFloatingWindow(title, child);
      function close(returnView: boolean, focus = false, closeWindow = true) {
        if (active.current?.close !== close) return;
        active.current = null;
        stopAppearance();
        stopLinks?.();
        stopTracking();
        child!.removeEventListener('pagehide', onClose);
        window.removeEventListener('pagehide', onLeave);
        if (returnView) {
          focusTrigger.current = focus || document.activeElement === document.body || document.activeElement === returnButton.current;
          if (returnToSlot(host, inline.current)) focusTrigger.current = false;
          setPopup(null);
        }
        if (closeWindow && !child!.closed) child!.close();
        if (focus) window.focus();
      }
      const onClose = () => close(true, false, false);
      const onLeave = () => close(true);
      active.current = {close};
      child.addEventListener('pagehide', onClose, {once: true});
      window.addEventListener('pagehide', onLeave, {once: true});
      frame.append(host);
      setPopup(child);
    } catch {
      active.current?.close(true);
      if (!child.closed) child.close();
      setBlocked(true);
    }
  }

  const popIn = () => active.current?.close(true, true);
  const button = enabled && !popup ? <button ref={trigger} type="button" className="v7-button v7-secondary lemma-popout-trigger"
    aria-label={'Pop out ' + title} aria-disabled={opening || undefined} onClick={() => {void launch();}}>
    <PictureInPicture2 size={18} aria-hidden="true"/><span>Pop out</span>
  </button> : null;

  return <>
    <div ref={inline} className="lemma-popout-slot">
      {popup && <div className="lemma-popout-notice">
        <p>{title} is open in another window.</p>
        <button ref={returnButton} type="button" className="v7-button v7-secondary" onClick={popIn}>Pop in</button>
      </div>}
    </div>
    {createPortal(<PopupContext.Provider value={popup ? {window: popup, popIn} : null}>
      {popup && <header className="lemma-popout-bar">
        <strong>{title}</strong>
        <button ref={popupButton} type="button" className="v7-button v7-secondary" onClick={popIn}>Pop in</button>
      </header>}
      {children({button, floating: !!popup})}
      {enabled && blocked && <p className="lemma-popout-error" role="status">Could not open a window. Allow pop-ups for Lemma and try again.</p>}
    </PopupContext.Provider>, host)}
  </>;
}
