import './chrome.css';

/** V12 · the one Lemma mark (spec section 5): a 28-unit tile, radius 8, with the script ℓ drawn as one 2.3-unit stroke,
 *  in the mark tile and mark ink tokens (day #F3E4E8 / #A8476D, night #443138 / #F2B8CB). Never smaller than 24 px. */
export const MARK_PATH = 'M8.6 18.7 C10.9 17.2 12.9 14.7 14.1 11.9 C15.4 8.8 15.6 5.6 13.7 4.9 C11.8 4.2 10.5 7.2 10.3 10.4 '
  + 'C10.1 13.7 10.6 17.6 12.4 19.6 C13.7 21 15.6 20.9 17.6 19.2';
export const MARK_SIZES = [24, 28, 40, 48, 64] as const;
export type MarkSize = typeof MARK_SIZES[number];

export function Mark({size = 28, decorative = false, className = ''}: {size?: MarkSize; decorative?: boolean; className?: string}) {
  return <svg className={`v12-mark ${className}`.trim()} data-mark={size} width={size} height={size} viewBox="0 0 28 28"
    focusable="false" role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : 'Lemma'}
    aria-hidden={decorative || undefined}>
    <rect className="v12-mark-tile" width="28" height="28" rx="8"/>
    <path className="v12-mark-ink" transform="translate(2 1.6)" d={MARK_PATH} fill="none" strokeWidth="2.3"
      strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}

/** The mark with the "Lemma" wordmark: welcome (48), the desktop rail (40) and About only, never in a bar. */
export function Lockup({size = 48, className = ''}: {size?: 40 | 48; className?: string}) {
  return <span className={`v12-lockup ${className}`.trim()} data-v12-lockup={size}>
    <Mark size={size} decorative/>
    <span className="v12-wordmark">Lemma</span>
  </span>;
}
