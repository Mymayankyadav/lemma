import {useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode} from 'react';
import {layerLauncher, registerLayer, requestLayerClose, topLayerElement} from '../v7/layers';
import './components.css';
import {SheetHead} from '../v12/BarSlot';
import {v12On} from '../v12/flag';

const detents = ['peek', 'half', 'full'] as const;
const detentLabels = {peek: 'Peek', half: 'Half', full: 'Full'};
const stops = 'a[href],button,input:not([type="hidden"]),select,textarea,[tabindex],[contenteditable="true"]';
const sideQuery = '(min-width: 900px)';
const dragThreshold = 36;

export type SheetDetent = typeof detents[number];

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  initialDetent?: SheetDetent;
  primary?: {label: string; onClick: () => void; disabled?: boolean};
  cancelLabel?: string;
  returnTarget?: () => HTMLElement | null;
}

function focusStops(dialog: HTMLDialogElement) {
  const hasLayout = dialog.ownerDocument.documentElement.getClientRects().length > 0;
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>(stops)).filter(control =>
    control.tabIndex >= 0 && control.closest('dialog') === dialog
    && !control.matches(':disabled') && !control.closest('[hidden], [inert]')
    && (!hasLayout || control.getClientRects().length > 0)
    && getComputedStyle(control).visibility === 'visible',
  );
  return controls.filter(control => {
    if (!(control instanceof HTMLInputElement) || control.type !== 'radio' || !control.name) return true;
    const first = controls.find(candidate =>
      candidate instanceof HTMLInputElement && candidate.type === 'radio' && candidate.name === control.name
      && candidate.form === control.form && candidate.checked,
    );
    return !first || first === control;
  }).sort((a, b) => (a.tabIndex || Number.MAX_SAFE_INTEGER) - (b.tabIndex || Number.MAX_SAFE_INTEGER));
}

export function Sheet({open, ...props}: SheetProps) {
  return open ? <OpenSheet {...props} /> : null;
}

function OpenSheet({title, onClose, initialDetent = 'half', primary, cancelLabel = 'Cancel', returnTarget, children}: Omit<SheetProps, 'open'>) {
  const [index, setIndex] = useState(() => detents.indexOf(initialDetent));
  const [offset, setOffset] = useState(0);
  const [ready, setReady] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const latest = useRef({onClose, returnTarget});
  latest.current = {onClose, returnTarget};
  const drag = useRef<{pointerId: number; start: number; horizontal: boolean; direction: number} | null>(null);
  const dragged = useRef(false);
  const id = useId();
  const detent = detents[index];

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const doc = dialog.ownerDocument;
    const trigger = layerLauncher(doc);
    const release = registerLayer({
      element: dialog,
      role: 'S3',
      owner: topLayerElement(doc),
      trigger,
      returnTarget: () => latest.current.returnTarget?.() ?? null,
      dismiss: () => latest.current.onClose(),
    });
    const heading = headingRef.current!;
    heading.setAttribute('autofocus', '');
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.open = true;
    heading.removeAttribute('autofocus');
    if (doc.activeElement !== heading) heading.focus({preventScroll: true});
    setReady(true);
    return () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.open = false;
      release();
    };
  }, []);

  function close(reason: 'close' | 'escape' | 'backdrop' | 'drag') {
    if (dialogRef.current) requestLayerClose(dialogRef.current, reason);
  }

  function handleKeys(event: KeyboardEvent<HTMLDialogElement>) {
    const dialog = event.currentTarget;
    if (event.defaultPrevented || !(event.target instanceof Element) || event.target.closest('dialog') !== dialog
      || topLayerElement(dialog.ownerDocument) !== dialog) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close('escape');
    } else if (event.key === 'Tab') {
      const controls = focusStops(dialog);
      const active = dialog.ownerDocument.activeElement;
      const edge = event.shiftKey ? controls[0] : controls.at(-1);
      if (active === edge || !controls.some(control => control === active)) {
        event.preventDefault();
        const next = event.shiftKey ? controls.at(-1) : controls[0];
        (next ?? headingRef.current)?.focus();
      }
    }
  }

  function resizeWithKeys(event: KeyboardEvent<HTMLButtonElement>) {
    const {key} = event;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const grow = key === 'ArrowUp' || key === (rtl ? 'ArrowRight' : 'ArrowLeft');
    const shrink = key === 'ArrowDown' || key === (rtl ? 'ArrowLeft' : 'ArrowRight');
    if (!grow && !shrink && key !== 'Home' && key !== 'End') return;
    event.preventDefault();
    if (key === 'Home') setIndex(0);
    else if (key === 'End') setIndex(detents.length - 1);
    else setIndex(current => Math.min(detents.length - 1, Math.max(0, current + (grow ? 1 : -1))));
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    const horizontal = event.currentTarget.ownerDocument.defaultView?.matchMedia?.(sideQuery).matches ?? false;
    const direction = horizontal && getComputedStyle(event.currentTarget).direction === 'rtl' ? 1 : -1;
    drag.current = {pointerId: event.pointerId, start: horizontal ? event.clientX : event.clientY, horizontal, direction};
    dragged.current = false;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function displacement(event: PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (!start || start.pointerId !== event.pointerId) return null;
    return ((start.horizontal ? event.clientX : event.clientY) - start.start) * start.direction;
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const distance = displacement(event);
    if (distance === null) return;
    if (Math.abs(distance) > 8) dragged.current = true;
    if (dragged.current) setOffset(distance);
  }

  function resetDrag() {
    drag.current = null;
    setOffset(0);
  }

  function finishDrag(event: PointerEvent<HTMLButtonElement>) {
    const distance = displacement(event);
    if (distance === null) return;
    resetDrag();
    if (Math.abs(distance) < dragThreshold) return;
    dragged.current = true;
    const next = index + Math.sign(distance);
    if (next < 0) close('drag');
    else setIndex(Math.min(next, detents.length - 1));
  }

  const handle = <button type="button" className="v8-control v8-sheet-handle" aria-label={`Sheet size, ${detentLabels[detent]}`}
    aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End" onKeyDown={resizeWithKeys}
    onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={finishDrag}
    onPointerCancel={resetDrag} onLostPointerCapture={event => {
      if (event.target === event.currentTarget) resetDrag();
    }}
    onClick={event => {
      if (!event.detail || !dragged.current) setIndex(current => (current + 1) % detents.length);
      dragged.current = false;
    }}><span aria-hidden="true" /></button>;

  return <dialog ref={dialogRef} className="v8-sheet" data-v8-detent={detent} aria-modal="true" aria-labelledby={id}
    data-v8-dragging={offset !== 0 || undefined}
    style={offset ? {'--v8-sheet-drag': `${offset}px`} as CSSProperties : undefined}
    onKeyDown={handleKeys} onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      event.stopPropagation();
      close('escape');
    }} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close('backdrop');
    }}>
    {v12On() ? <SheetHead id={id} title={title} headingRef={headingRef} grabber={handle} onClose={() => close('close')}/>
      : <header className="v8-sheet-header">
      {handle}
      <h2 id={id} ref={headingRef} className="v8-sheet-title" tabIndex={-1}>{title}</h2>
    </header>}
    <div className="v8-sheet-body">{ready && children}</div>
    {(!v12On() || cancelLabel !== 'Cancel' || primary) && <footer className="v8-sheet-footer">
      {(!v12On() || cancelLabel !== 'Cancel') && <button type="button" className="v8-control v8-action-button" onClick={() => close('close')}>{cancelLabel}</button>}
      {primary && <button type="button" className="v8-control v8-action-button v8-primary"
        onClick={primary.onClick} disabled={primary.disabled}>{primary.label}</button>}
    </footer>}
  </dialog>;
}
