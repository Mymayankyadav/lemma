import type {ReactNode} from 'react';
import {Bar} from '../../ui/line';

/** OS-L109 · the one place where the bar is connected to the app. Today the field and the ℓ open Lemma's Search with its
 *  present rules, and `end` is the paperclip with its menu (V7Shell's Capture). The bar's writing props (`text`, `marks`,
 *  `action`, `result`, `list`, `onSubmit`, `onUndo`, `onChange`; ui/line/Bar.tsx) are not used yet. */
export default function BarHost({placeholder, end}: {placeholder?: string; end?: ReactNode}) {
  const search = (opener: HTMLElement) => window.dispatchEvent(new CustomEvent('v7:search', {detail: opener}));
  return <Bar placeholder={placeholder} end={end} onMark={event => search(event.currentTarget)} onOpen={event => search(event.currentTarget)}/>;
}
