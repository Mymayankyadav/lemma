import './v11.css';

/** V11-02 · the one Lemma mark: a 28-unit tile, radius 8, with the script ℓ drawn as one 2.3-unit stroke.
 *  Colours come from the v11 tokens (day #F3E4E8 / #A8476D, night #443138 / #F2B8CB). Never smaller than 24 px. */
export const MARK_PATH = 'M8.6 18.7 C10.9 17.2 12.9 14.7 14.1 11.9 C15.4 8.8 15.6 5.6 13.7 4.9 C11.8 4.2 10.5 7.2 10.3 10.4 '
  + 'C10.1 13.7 10.6 17.6 12.4 19.6 C13.7 21 15.6 20.9 17.6 19.2';
export const MARK_SIZES = [24, 28, 40, 64] as const;
export type MarkSize = typeof MARK_SIZES[number];

export function Mark({size = 28, decorative = false, className = ''}: {size?: MarkSize; decorative?: boolean; className?: string}) {
  return <svg className={`v11-mark ${className}`.trim()} width={size} height={size} viewBox="0 0 28 28" focusable="false"
    role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : 'Lemma'} aria-hidden={decorative || undefined}
    data-v11-mark="">
    <rect className="v11-mark-tile" width="28" height="28" rx="8"/>
    <path className="v11-mark-ink" transform="translate(2 1.6)" d={MARK_PATH} fill="none" strokeWidth="2.3"
      strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}

/** The mark with the "Lemma" wordmark: welcome, splash, the expanded desktop rail and About only, never in a bar. */
export function Lockup({size = 40, className = ''}: {size?: 28 | 40 | 64; className?: string}) {
  return <span className={`v11-lockup ${className}`.trim()} data-v11-lockup="">
    <Mark size={size} decorative/>
    <span className="v11-wordmark">Lemma</span>
  </span>;
}
