import type {ButtonHTMLAttributes, MouseEventHandler, ReactNode, Ref} from 'react';
import {V12Icon, type V12IconName} from './icons';
import './chrome.css';
import './pages.css';

/** V12 · a 44 px bar slot holding one 22 px icon (spec section 6). Other button attributes (a page's data-* hooks, such
 *  as Money's search scope) pass through, as the v8 bar's IconButton passed them. */
export function BarSlot({icon, label, onClick, disabled, pressed, ...attributes}: {icon: V12IconName | ReactNode; label: string;
  onClick?: MouseEventHandler<HTMLButtonElement>; disabled?: boolean; pressed?: boolean}
  & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'disabled' | 'children' | 'type' | 'className'>) {
  return <button {...attributes} type="button" className="v12-slot" aria-label={label} title={label} onClick={onClick} disabled={disabled}
    aria-pressed={pressed}>
    {typeof icon === 'string' ? <V12Icon name={icon as V12IconName}/> : icon}
  </button>;
}

/** V12 · the sheet tier (spec section 6): the grabber on phones, an 18/600 title and Close. A sheet that steps inside
 *  itself keeps Back before the title, so the step can be left without closing the sheet. */
export function SheetHead({id, title, hideTitle, onBack, onClose, closeLabel = 'Close', headingRef, grabber}: {id: string; title: ReactNode;
  hideTitle?: boolean; onBack?: () => void; onClose?: () => void; closeLabel?: string; headingRef?: Ref<HTMLHeadingElement>;
  /** A sheet with detents passes its own resize handle, drawn as the grabber. */
  grabber?: ReactNode}) {
  return <header className="v12-sheet-head" data-tier="sheet" data-lead={onBack ? 'back' : 'none'} data-v12-chrome="">
    {grabber ? <span className="v12-grabber-slot">{grabber}</span> : <span className="v12-grabber" aria-hidden="true"/>}
    {onBack && <div data-v12-lead="" className="v12-lead"><BarSlot icon="back" label="Back" onClick={onBack}/></div>}
    <div className="v12-titles">
      <h2 id={id} ref={headingRef} className={hideTitle ? 'v7-sr-only' : 'v12-title'} tabIndex={-1} data-reading-anchor="">{title}</h2>
    </div>
    <div className="v12-actions">{onClose && <BarSlot icon="close" label={closeLabel} onClick={onClose}/>}</div>
  </header>;
}

/** V12 · a sheet the frames draw as a page: the detail tier's Back, title and parent line. The dialog keeps its name,
 *  focus and Escape; Back closes it (or steps back, for a sheet with steps). */
export function PageHead({id, title, parent, onBack, backLabel}: {id: string; title: ReactNode; parent: string; onBack?: () => void;
  backLabel: string}) {
  return <header className="v12-pg-head" data-tier="detail" data-v12-chrome="">
    {onBack && <BarSlot icon="back" label={backLabel} onClick={onBack}/>}
    <div className="v12-titles">
      <h2 id={id} className="v12-title" tabIndex={-1} data-reading-anchor="">{title}</h2>
      <span className="v12-sub">{parent}</span>
    </div>
  </header>;
}
