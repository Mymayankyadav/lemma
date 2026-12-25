import type {ReactNode} from 'react';
import {useLineFrame, type LineFrameRequest} from './frameState';
import '../../ui/line';
import './frame.css';

/** OS-L109 · the outside of every new page: the main landmark on the page's ground, with room for the frame below it.
 *  `placeholder`, `scene`, `bar` and `places` speak to the frame. */
export function LinePage({label, className, children, ...frame}: LineFrameRequest & {label: string; className?: string; children: ReactNode}) {
  useLineFrame(frame);
  return <main id="main-content" className={'ln-page' + (className ? ' ' + className : '')} aria-label={label}>{children}</main>;
}
