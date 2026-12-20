import {createContext, useContext, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {baseSurfaceMotionEnabled,surfaceBetaEnabled,useSurfaceBeta} from '../../app/surfaceBeta';
import {ChevronLeft, X} from 'lucide-react';
import {Button,IconButton} from './Controls';
import {dismissTopLayer, isLayerHandoff, layerLauncher, registerLayer, requestLayerClose, topLayerElement, type DismissReason} from './layers';
import {finishChoiceExit, finishSheetExit, prepareSheetStep, retainSheetExit} from './sheetPresence';
import './layers.css';
import {PageHead,SheetHead} from '../v12/BarSlot';
import {v12On} from '../v12/flag';

/** A phone selection step can render alongside the editor, outside its scrolling body, without losing its state. */
export const SheetHost = createContext<HTMLDialogElement | null>(null);
const InDialog = createContext(false);

/** Replace only the presentation. The owner and any hidden draft fields stay mounted. */
export function presentSheetStep(host: HTMLDialogElement, panel: HTMLElement, titleId: string) {
  const enter = prepareSheetStep(host,1);
  const previousTitle = host.getAttribute('aria-labelledby');
  const previous = host.querySelector<HTMLElement>(':scope > [data-current-step]');
  previous?.removeAttribute('data-current-step');
  if (previous) previous.hidden = true;
  panel.hidden = false;
  host.dataset.choiceStep = '';
  panel.dataset.currentStep = '';
  host.setAttribute('aria-labelledby',titleId);
  enter?.();
  return () => {
    if (!panel.hasAttribute('data-current-step')) return;
    const leave = prepareSheetStep(host,-1);
    delete panel.dataset.currentStep;
    panel.hidden = true;
    if (previous?.isConnected) {previous.hidden = false; previous.dataset.currentStep = '';}
    else delete host.dataset.choiceStep;
    if (previousTitle) host.setAttribute('aria-labelledby',previousTitle);
    leave?.();
  };
}

function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
  const dialog = event.currentTarget, active = dialog.ownerDocument.activeElement;
  if (active?.closest('dialog') !== dialog) return;
  // Only the live step participates in the tab cycle. Animated exit copies are inert,
  // but their descendants still have client rects and tabIndex values.
  const scope = dialog.querySelector<HTMLElement>(':scope > [data-current-step]') ?? dialog;
  const controls = Array.from(scope.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]'))
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.closest('dialog') === dialog
      && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible');
  const radio = (el: Element | null | undefined) => el instanceof HTMLInputElement && el.type === 'radio' ? el.name : '';
  const first = controls[0], last = controls.at(-1), edge = event.shiftKey ? first : last;
  if (edge && active !== edge && !(radio(edge) && radio(active) === radio(edge))
    && !(event.shiftKey && active instanceof HTMLElement && active.tabIndex < 0)) return;
  event.preventDefault();
  const opposite = event.shiftKey ? last : first;
  (controls.find(el => radio(opposite) && radio(el) === radio(opposite) && el.matches(':checked')) ?? opposite ?? dialog).focus();
}

export interface SheetProps {
  open: boolean; onClose: () => void; title: ReactNode; children: ReactNode;
  eyebrow?: string; footer?: ReactNode; full?: boolean; className?: string;
  hideTitle?: boolean; closeLabel?: string; focusTitle?: boolean; containFocus?: boolean;
  dirty?: boolean; onRequestDiscard?: () => void; onBack?: () => void;
  historyEntry?: boolean;
  returnTarget?: () => HTMLElement | null;
  surfaceRole?: 'S3' | 'S5';
  /** V12: the frames draw this sheet as a page (detail bar with this parent line); other looks keep the sheet. */
  page?: string;
}
function presentation(open:boolean,owner:HTMLDialogElement|null) {
  const beta = open && surfaceBetaEnabled();
  const foundations = beta;
  const phone = typeof matchMedia === 'function' && !matchMedia('(min-width:700px)').matches;
  const current = beta ? topLayerElement()?.closest<HTMLDialogElement>('dialog[open]') : null;
  const parent = current?.hasAttribute('data-v7-lifted') ? current : beta ? owner : null;
  return {open,motion:open&&baseSurfaceMotionEnabled(),foundations,
    stepHost:foundations&&phone&&owner ? owner : parent?.hasAttribute('data-v7-lifted') ? parent : null};
}
export function Sheet(props: SheetProps) {
  const owner = useContext(SheetHost), nested = useContext(InDialog);
  // React mounts child effects first. Open the native owner before presenting a pre-opened descendant.
  if (props.open && nested && !owner) return null;
  return <BoundSheet {...props} owner={owner}/>;
}
function BoundSheet({owner,...props}:SheetProps & {owner:HTMLDialogElement|null}) {
  const [session,setSession] = useState(() => presentation(props.open,owner));
  // An open editor retains its DOM, draft and trigger while this device's preference changes.
  if (session.open !== props.open) {
    setSession(presentation(props.open,owner));
  }
  return session.stepHost && props.open ? <EmbeddedSheet {...props} host={session.stepHost}/>
    : <DialogSheet {...props} motion={session.motion} foundations={session.foundations}/>;
}

/** At modal depth two, an editor or discard alert occupies the current card instead of adding another scrim. */
function EmbeddedSheet({host,...props}: SheetProps & {host: HTMLDialogElement}) {
  const id = useId(), ref = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [guard,setGuard] = useState(false);
  useLayoutEffect(() => {
    const panel = ref.current!;
    const trigger = layerLauncher(host.ownerDocument);
    const restore = presentSheetStep(host,panel,id);
    const release = registerLayer({element:panel,role:'step',owner:host,trigger,
      dirty:() => !!latest.current.dirty, historyEntry:() => !!latest.current.historyEntry,
      returnTarget:() => latest.current.returnTarget?.() ?? null, dismiss: reason => {
        const current = latest.current;
        if (current.onBack && (reason === 'escape' || reason === 'back')) current.onBack();
        else if (current.dirty) {if (current.onRequestDiscard) current.onRequestDiscard(); else setGuard(true);}
        else current.onClose();
      }});
    initialFocus(panel,id,latest.current)?.focus({preventScroll:true});
    return () => {restore(); release();};
  },[host,id]);
  return createPortal(<SheetHost.Provider value={host}>
    <div ref={ref} className="v7-choice-step" data-v7-layer="overlay" role={props.surfaceRole === 'S5' ? 'alertdialog' : 'group'} aria-labelledby={id}>
      <SheetHeader {...props} id={id} onBack={props.onBack??props.onClose}
        onClose={() => {if(ref.current)requestLayerClose(ref.current,'close');}}/>
      <div className="v7-sheet-body"><SheetEyebrow label={props.eyebrow}/>{props.children}</div>
      {props.footer && <footer className="v7-sheet-footer">{props.footer}</footer>}
    </div>
    {guard && <DiscardSheet onKeep={() => setGuard(false)} onDiscard={latest.current.onClose}/>}
  </SheetHost.Provider>,host);
}

function DiscardSheet({onKeep,onDiscard}: {onKeep:() => void;onDiscard:() => void}) {
  return <Sheet open onClose={onKeep} title="Discard changes?" surfaceRole="S5"
    footer={<><Button data-v7-autofocus="true" onClick={onKeep}>Keep editing</Button>
      <Button destructive onClick={onDiscard}>Discard changes</Button></>}>
    <p>Your unsaved changes will be lost.</p>
  </Sheet>;
}

function initialFocus(panel: HTMLElement, id: string, props: SheetProps) {
  const title = panel.ownerDocument.getElementById(id);
  if (props.focusTitle) return title;
  return panel.querySelector<HTMLElement>('[data-v7-autofocus="true"]') ??
    (props.surfaceRole==='S5'?panel.querySelector<HTMLElement>('.v7-sheet-footer button:not(.v7-danger)'):null) ?? title;
}

function DialogSheet(props: SheetProps & {motion: boolean;foundations: boolean}) {
  const {open, children, full, className, containFocus = true, eyebrow, footer, surfaceRole = 'S3'} = props;
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  const [host, setHost] = useState<HTMLDialogElement | null>(null);
  const [guard, setGuard] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) {
      setHost(null);
      setGuard(false);
      return;
    }
    const doc = dialog.ownerDocument;
    const trigger = layerLauncher(doc);
    const parent = topLayerElement(doc);
    finishChoiceExit(doc);
    const continuing = finishSheetExit(doc) || isLayerHandoff(doc);
    dialog.toggleAttribute('data-layer-handoff', continuing);
    dialog.toggleAttribute('data-v7-lifted', !!parent?.closest('dialog[open]') || !!dialog.parentElement?.closest('dialog[open]'));
    function dismiss(reason: DismissReason) {
      const current = latest.current;
      if (current.onBack && (reason === 'back' || reason === 'escape')) { current.onBack(); return; }
      if (current.dirty) {
        if (current.onRequestDiscard) current.onRequestDiscard();
        else setGuard(true);
        return;
      }
      current.onClose();
    }
    const release = registerLayer({element:dialog, role:surfaceRole, owner:parent, trigger,
      dirty:() => !!latest.current.dirty, historyEntry:() => !!latest.current.historyEntry,
      returnTarget:() => latest.current.returnTarget?.() ?? null, dismiss});
    const focus = initialFocus(dialog,id,latest.current);
    const nativeFocus=focus&&!focus.hasAttribute('autofocus');
    if(nativeFocus)focus.setAttribute('autofocus','');
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open','');
    if(nativeFocus)focus.removeAttribute('autofocus');
    if(focus&&doc.activeElement!==focus)focus.focus({preventScroll:true});
    setHost(dialog);
    return () => {
      if (props.motion && topLayerElement(doc) === dialog && !isLayerHandoff(doc)) retainSheetExit(dialog);
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      release();
    };
  }, [open, surfaceRole, props.motion, id]);
  return <dialog ref={ref} className={`v7-sheet${full ? ' v7-sheet-full' : ''}${className ? ' '+className : ''}${props.page && v12On() ? ' v12-page-sheet' : ''}`}
    aria-labelledby={id} data-surface-role={surfaceRole} data-v7-layer="overlay" data-sheet-motion={props.motion ? '' : undefined}
    data-v7-detent={props.foundations ? full ? 'large' : 'content' : undefined}
    onKeyDown={event => {
      if (event.defaultPrevented || event.target instanceof Element && event.target.closest('dialog') !== event.currentTarget) return;
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); dismissTopLayer('escape', event.currentTarget.ownerDocument);
      } else if (containFocus && event.key === 'Tab') trapTab(event);
    }}
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault(); event.stopPropagation(); dismissTopLayer('escape', event.currentTarget.ownerDocument);
    }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
        const dialog=event.currentTarget, top=topLayerElement(dialog.ownerDocument);
        if (top===dialog || top?.matches('[data-current-step]')&&dialog.contains(top)) requestLayerClose(top,'backdrop');
      }
    }}>
    {(open || host) && <InDialog.Provider value><SheetHost.Provider value={host}>
      <div className="v7-grabber" aria-hidden="true"/>
      <SheetHeader {...props} id={id}
        onClose={() => {if(ref.current)requestLayerClose(ref.current,'close');}}/>
      <div className="v7-sheet-body"><SheetEyebrow label={eyebrow}/>{children}</div>
      {footer && <footer className="v7-sheet-footer">{footer}</footer>}
      {open && guard && <DiscardSheet onKeep={() => setGuard(false)} onDiscard={() => {setGuard(false); latest.current.onClose();}}/>}
    </SheetHost.Provider></InDialog.Provider>}
  </dialog>;
}

function SheetEyebrow({label}: {label?: string}) {
 const uiBeta=useSurfaceBeta();
  return label && uiBeta ? <span className="v7-sheet-eyebrow">{label}</span> : null;
}

export function SheetHeader({title,id,onBack,onClose,closeLabel='Close',hideTitle,eyebrow,page}: Pick<SheetProps,'title'|'onBack'|'closeLabel'|'hideTitle'|'eyebrow'|'page'> & {id:string;onClose?:()=>void}) {
 const uiBeta=useSurfaceBeta();
 // V12: the sheet head keeps every Back the v7 head has (a step inside a sheet, a chooser over its editor).
 if(v12On()&&page)return <PageHead id={id} title={title} parent={page} onBack={onBack??onClose} backLabel={onBack?'Back':closeLabel}/>;
 if(v12On())return <SheetHead id={id} title={title} hideTitle={hideTitle} onBack={onBack} onClose={onClose} closeLabel={closeLabel}/>;
  return <header className="v7-sheet-header">
    {onBack&&<IconButton label="Back" onClick={onBack}><ChevronLeft aria-hidden="true"/></IconButton>}
    <div className="v7-sheet-heading">
      {eyebrow&&!uiBeta&&<p className="v7-eyebrow">{eyebrow}</p>}
      <h2 id={id} className={hideTitle ? 'v7-sr-only' : 'v7-sheet-title'} tabIndex={-1} data-reading-anchor="">{title}</h2>
    </div>
    {onClose&&<IconButton label={closeLabel} onClick={onClose}><X aria-hidden="true"/></IconButton>}
  </header>;
}
