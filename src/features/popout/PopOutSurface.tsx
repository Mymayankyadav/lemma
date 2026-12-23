import {createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {PictureInPicture2} from 'lucide-react';
import {lineOn} from '../../ui/line/flag';
import {Icon} from '../../ui/line/Icon';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {isNative} from '../../platform/native';
import {canPopOut, openPopOut, popOutEnabled, watchOpenBeside} from './browser';
import {mirrorAttributes, preparePopOutDocument} from './appearance';
import {trackFloatingWindow, type FloatingView} from './floatingWindow';
import './popout.css';

type Controls = {button: ReactNode; floating: boolean};
type MainProps = ComponentPropsWithoutRef<'main'>;
type Page = Pick<MainProps, 'id' | 'className' | 'aria-label'> & {
  [attribute: `data-${string}`]: string | boolean | undefined;
};
type PageEvents = Pick<MainProps, 'onFocusCapture' | 'onBlurCapture' | 'onClick'>;
type Props = {title: FloatingView; page?: Page; pageEvents?: PageEvents;
  /** Pop in returns focus to the trigger. A trigger kept in a sheet that has closed is not on the page; focus then goes
   *  to the control that opens that sheet. */
  opener?: () => HTMLElement | null | undefined;
  children: (controls: Controls) => ReactNode};
const PopupContext = createContext<{window: Window; popIn: () => void} | null>(null);

export function usePopOutWindow() {
  return useContext(PopupContext)?.window ?? window;
}

export function usePopIn() {
  return useContext(PopupContext)?.popIn;
}

/** The same portal container carries the view between documents without mounting another app or losing drafts. */
export function PopOutSurface({title, page, pageEvents, opener, children}: Props) {
  useSurfaceBeta();
  const enabled = popOutEnabled() && canPopOut(window);
  // Keep one portal for the visit so toggling Beta never remounts a draft.
  const [host] = useState(() => {
    if (typeof window === 'undefined' || isNative() || !canPopOut(window)) return null;
    const container = document.createElement('div');
    container.className = 'lemma-popout-content';
    return container;
  });
  if (host) return <Surface title={title} enabled={enabled} host={host} page={page} pageEvents={pageEvents} opener={opener}>{children}</Surface>;
  const content = children({button: null, floating: false});
  return page ? <main {...page} {...pageEvents}>{content}</main> : content;
}

/** Adopting a dialog between documents drops it from the old native top layer. */
function returnToSlot(host: HTMLElement, anchor: HTMLTemplateElement | null) {
  if (!anchor?.parentNode) return false;
  const dialogs = Array.from(host.querySelectorAll<HTMLDialogElement>('dialog[open]'));
  for (const dialog of dialogs) dialog.close?.();
  anchor.after(host);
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

function Surface({title, page, pageEvents, opener, children, enabled, host}: Props & {enabled: boolean; host: HTMLDivElement}) {
  const inline = useRef<HTMLTemplateElement | null>(null);
  const anchor = useCallback((node: HTMLTemplateElement | null) => {
    inline.current = node;
    if (!host.parentNode) node?.after(host);
  }, [host]);
  const trigger = useRef<HTMLButtonElement>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const popupButton = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const pending = useRef(false);
  const active = useRef<OpenWindow | null>(null);
  const focusTrigger = useRef(false);
  const [popup, setPopup] = useState<{window: Window; toolbar: HTMLElement} | null>(null);
  const [opening, setOpening] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const popIn = useCallback(() => active.current?.close(true, true), []);

  useLayoutEffect(() => {
    if (!host.parentNode) inline.current?.after(host);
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
      (trigger.current?.isConnected ? trigger.current : opener?.())?.focus({preventScroll: true});
    }
  }, [popup]);

  async function launch() {
    if (!enabled || pending.current || active.current) return;
    const attempt = ++request.current;
    pending.current = true;
    setBlocked(false);
    setOpening(true);
    const size = lineOn() ? title==='Tutor' ? {width:640,height:752} : {width:430,height:700} : undefined;
    const child = await openPopOut(window,size);
    if (attempt !== request.current) {child?.close(); return;}
    pending.current = false;
    setOpening(false);
    if (!child || child.closed) {setBlocked(true); return;}
    const slot = inline.current?.parentElement;
    if (!slot) {child.close(); return;}

    try {
      const doc = child.document;
      const frame = doc.createElement('div');
      frame.className = 'lemma-popout-window';
      frame.dataset.view = title;
      const toolbar = doc.createElement('header');
      toolbar.className = 'lemma-popout-bar';
      const floatingSlot = doc.createElement(page ? 'main' : 'div');
      if (!page) floatingSlot.className = 'lemma-popout-slot';
      const reader = title === 'Reader Ask' || title === 'Note';
      let stopAppearance: (() => void) | undefined;
      let stopSurfaceAttributes: (() => void) | undefined;
      let stopLinks: (() => void) | undefined;
      let stopTracking: (() => void) | undefined;
      function close(returnView: boolean, focus = false, closeWindow = true) {
        if (active.current?.close !== close) return;
        active.current = null;
        stopAppearance?.();
        stopSurfaceAttributes?.();
        stopLinks?.();
        stopTracking?.();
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
      stopAppearance = preparePopOutDocument(document, doc, title);
      if (page) stopSurfaceAttributes = mirrorAttributes(slot, floatingSlot, Object.keys(page).map(name => name === 'className' ? 'class' : name));
      if (reader) {
        frame.classList.add('reader-frame');
        // Reader uses its own theme scope inside the legacy shell.
        const readerFrame = slot.closest('.reader-frame');
        if (readerFrame) stopSurfaceAttributes = mirrorAttributes(readerFrame, frame,
          ['data-v7', 'data-theme', 'data-colour-theme', 'data-contrast', 'data-v7-beta']);
        stopLinks = watchOpenBeside(doc, window);
      }
      frame.append(toolbar, floatingSlot);
      doc.body.append(frame);
      floatingSlot.append(host);
      stopTracking = trackFloatingWindow(title, {window: child, popIn});
      child.addEventListener('pagehide', onClose, {once: true});
      window.addEventListener('pagehide', onLeave, {once: true});
      setPopup({window: child, toolbar});
    } catch {
      active.current?.close(true);
      if (!child.closed) child.close();
      setBlocked(true);
    }
  }

  const button = enabled && !popup ? <button ref={trigger} type="button" className="v7-button v7-secondary lemma-popout-trigger"
    aria-label={'Pop out ' + title} aria-disabled={opening || undefined} onClick={() => {void launch();}}>
    <PictureInPicture2 size={18} aria-hidden="true"/><span>Pop out</span>
  </button> : null;

  // A routed page keeps its main element at the shell boundary for route
  // motion. Attach the host before its children's layout effects run.
  const content = <>
    <template ref={anchor}/>
    {popup && <div className="lemma-popout-notice">
      <p>{title} is open in another window.</p>
      <button ref={returnButton} type="button" className="v7-button v7-secondary" onClick={popIn}>
        {lineOn()?'Back into one window':'Pop in'}
      </button>
    </div>}
    {createPortal(<PopupContext.Provider value={popup ? {window: popup.window, popIn} : null}>
      {children({button, floating: !!popup})}
      {enabled && blocked && <p className="lemma-popout-error" role="status">Could not open a window. Allow pop-ups for Lemma and try again.</p>}
    </PopupContext.Provider>, host)}
  </>;
  return <>
    {page ? <main {...page} {...pageEvents}>{content}</main> : content}
    {/* The toolbar and view use sibling portal targets so the shell handles a click once. */}
    {popup && createPortal(<>
      <strong>{title}</strong>
      {lineOn() ? <>
        <button ref={popupButton} type="button" aria-label="Back into one window" onClick={popIn}><Icon name="collapse"/></button>
        {title!=='Tutor' && <button type="button" aria-label="Close" onClick={popIn}><Icon name="close"/></button>}
      </>:<button ref={popupButton} type="button" className="v7-button v7-secondary" onClick={popIn}>Pop in</button>}
    </>, popup.toolbar)}
  </>;
}
