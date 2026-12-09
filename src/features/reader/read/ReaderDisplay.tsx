import {useLayoutEffect, useRef, useState, type CSSProperties, type RefObject} from 'react';
import {Chip, Segmented, Sheet} from '../../../ui/v8';
import {captureReadingAnchor, restoreReadingAnchor} from '../shared/readingPosition';
import type {ReadingAnchor} from '../shared/readingModel';

export const READER_DISPLAY_KEY = 'lemma:reader-display:v8';
export type ReaderDisplay = {
  size: number;
  font: 'serif' | 'sans';
  spacing: 'comfortable' | 'compact' | 'airy';
  margins: 'narrow' | 'comfortable' | 'wide';
  theme: 'app' | 'warm-paper' | 'warm-graphite';
};
export const defaultReaderDisplay: ReaderDisplay = {
  size: 18, font: 'serif', spacing: 'comfortable', margins: 'comfortable', theme: 'app',
};

export function readReaderDisplay(value: string | null): ReaderDisplay {
  try {
    const saved: Partial<ReaderDisplay> | null = JSON.parse(value ?? 'null');
    return {
      size: typeof saved?.size === 'number' && Number.isFinite(saved.size) ? Math.max(14, Math.min(28, saved.size)) : 18,
      font: saved?.font === 'sans' ? 'sans' : 'serif',
      spacing: saved?.spacing === 'compact' || saved?.spacing === 'airy' ? saved.spacing : 'comfortable',
      margins: saved?.margins === 'narrow' || saved?.margins === 'wide' ? saved.margins : 'comfortable',
      theme: saved?.theme === 'warm-paper' || saved?.theme === 'warm-graphite' ? saved.theme : 'app',
    };
  } catch {return defaultReaderDisplay;}
}

export function useReaderDisplay(scroller: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [display, setDisplay] = useState<ReaderDisplay>(() => {
    if (!enabled) return defaultReaderDisplay;
    try {return readReaderDisplay(localStorage.getItem(READER_DISPLAY_KEY));} catch {return defaultReaderDisplay;}
  });
  const pendingAnchor = useRef<ReadingAnchor | null>(null);
  const update = (next: ReaderDisplay) => {
    if (scroller.current) pendingAnchor.current = captureReadingAnchor(scroller.current);
    setDisplay(next);
    try {localStorage.setItem(READER_DISPLAY_KEY, JSON.stringify(next));} catch { /* The controls also work with storage disabled. */ }
  };
  useLayoutEffect(() => {
    if (scroller.current && pendingAnchor.current) restoreReadingAnchor(scroller.current, pendingAnchor.current);
    pendingAnchor.current = null;
  }, [display, scroller]);
  const style = {
    '--reader-reading-size': `${display.size}px`,
    '--reader-reading-font': display.font === 'serif' ? 'var(--v8-serif)' : 'var(--v8-sans)',
    '--reader-reading-leading': {compact: 1.45, comfortable: 1.7, airy: 1.95}[display.spacing],
    '--reader-reading-margin': {narrow: '12px', comfortable: '20px', wide: '32px'}[display.margins],
  } as CSSProperties;
  return {display, update, style};
}

export function ReaderDisplaySheet({open, onClose, display, onChange}: {
  open: boolean; onClose: () => void; display: ReaderDisplay; onChange: (display: ReaderDisplay) => void;
}) {
  return <Sheet open={open} onClose={onClose} title="Display" initialDetent="half" cancelLabel="Done">
    <div className="reader-v8-display">
      <fieldset><legend>Text size</legend><div className="reader-v8-display-size">
        <Chip aria-label="Smaller text" disabled={display.size <= 14} onClick={() => onChange({...display, size: display.size - 1})}>A−</Chip>
        <output aria-live="polite">{display.size} px</output>
        <Chip aria-label="Larger text" disabled={display.size >= 28} onClick={() => onChange({...display, size: display.size + 1})}>A+</Chip>
      </div></fieldset>
      <Segmented label="Font" value={display.font} options={[{value: 'serif', label: 'Book'}, {value: 'sans', label: 'Sans'}]}
        onChange={font => onChange({...display, font: font as ReaderDisplay['font']})}/>
      <Segmented label="Line spacing" value={display.spacing} options={[{value: 'compact', label: 'Compact'}, {value: 'comfortable', label: 'Relaxed'}, {value: 'airy', label: 'Airy'}]}
        onChange={spacing => onChange({...display, spacing: spacing as ReaderDisplay['spacing']})}/>
      <Segmented label="Margins" value={display.margins} options={[{value: 'narrow', label: 'Narrow'}, {value: 'comfortable', label: 'Regular'}, {value: 'wide', label: 'Wide'}]}
        onChange={margins => onChange({...display, margins: margins as ReaderDisplay['margins']})}/>
      <Segmented label="Reading theme" value={display.theme} options={[{value: 'app', label: 'App'}, {value: 'warm-paper', label: 'Day'}, {value: 'warm-graphite', label: 'Night'}]}
        onChange={theme => onChange({...display, theme: theme as ReaderDisplay['theme']})}/>
    </div>
  </Sheet>;
}
