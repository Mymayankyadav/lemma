import type {ReactNode} from 'react';
import {Bar, type BarProps} from '../../ui/line';

/** OS-L109 · the one place where the bar is connected to the app. Today the field and the ℓ open Lemma's Search with its
 *  present rules, and `end` is the paperclip with its menu (V7Shell's Capture). The bar's writing props (`text`, `marks`,
 *  `action`, `result`, `list`, `onSubmit`, `onUndo`, `onChange`; ui/line/Bar.tsx) and its connected app (`assistant`,
 *  `asking`) are not used yet: what the bar does with a line, and which app is connected, is another task. */
export default function BarHost({placeholder, end, assistant, asking}: Pick<BarProps, 'placeholder' | 'end' | 'assistant' | 'asking'>) {
  const search = (opener: HTMLElement) => window.dispatchEvent(new CustomEvent('v7:search', {detail: opener}));
  return <Bar placeholder={placeholder} end={end} assistant={assistant} asking={asking} onMark={event => search(event.currentTarget)} onOpen={event => search(event.currentTarget)}/>;
}
