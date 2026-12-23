import {LINE_ICONS, type LineIconName} from './iconPaths';

export type {LineIconName};

/** One sign of the new look. Decorative: the control around it carries the words. */
export function Icon({name, size = 24, stroke = 2}: {name: LineIconName; size?: number; stroke?: number}) {
  return <svg className="ln-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{LINE_ICONS[name]}</svg>;
}

/** The ℓ: one line and one dot. */
export function LineMark({size = 30}: {size?: number}) {
  return <svg className="ln-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3.6 19.2C8.4 18.2 16.6 12.4 16.6 6.6C16.6 4.1 15.2 2.7 13.4 2.7C10.6 2.7 8.7 6.7 8.7 12C8.7 17.2 10.6 20.6 13.7 20.6C16.3 20.6 18.6 19 20.6 16.6"
      fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
    <circle cx="12.9" cy="7.3" r="1.55" fill="currentColor"/>
  </svg>;
}
