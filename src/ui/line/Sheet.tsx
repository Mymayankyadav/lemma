import type {ReactNode} from 'react';
import {Sheet as BaseSheet, type SheetProps} from '../v7/Sheet';

/** OS-L109 · a sheet of the new look. The dialog, its focus, Back, Escape and unsaved-changes question are the app's own
 *  (ui/v7/Sheet); this gives it the new head: a grabber, a 25/30 title with a quiet line under it, and Close. */
export function Sheet({title, sub, className, children, ...rest}: Omit<SheetProps, 'eyebrow' | 'page' | 'title'> & {title: ReactNode; sub?: ReactNode}) {
  return <BaseSheet {...rest} className={'ln-sheet' + (className ? ' ' + className : '')}
    title={sub ? <>{title}<span className="ln-sheet-sub" aria-hidden="true">{sub}</span></> : title}>
    {sub && <p className="ln-sr">{sub}</p>}
    <div data-part="sheet-content">{children}</div>
  </BaseSheet>;
}
