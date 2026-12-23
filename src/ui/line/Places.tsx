import type {MouseEvent} from 'react';
import {Link} from 'react-router';

export type Place = {to: string; label: string; count?: number; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void};

// The signs of the design's large-text screen (Design files/pages/BigText): Today, Tutor, Life, Web.
const SIGNS = [
  <><circle cx="12" cy="12" r="4"/><path d="M12 3v2.200M12 18.800V21M3 12h2.200M18.800 12H21M5.600 5.600l1.600 1.600M16.800 16.800l1.600 1.600M18.400 5.600l-1.600 1.600M7.200 16.800l-1.600 1.600"/></>,
  <path d="M4 5.500h16v11h-9l-4.500 3.800v-3.800H4z"/>,
  <path d="M4 11.500 12 4.500l8 7M6 10v9.500h4.500V14h3v5.500H18V10"/>,
  <><circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c2.600 2.400 3.800 5.300 3.800 8.500s-1.200 6.100-3.800 8.500c-2.600-2.400-3.800-5.300-3.800-8.500s1.200-6.100 3.800-8.500z"/></>,
];

/** OS-L109 · the places row under the bar. The current place has a ringed dot, more weight and `aria-current`. Where the
 *  four words no longer fit (large text), each place shows its sign and keeps its word for a screen reader. */
export function Places({places, current, putAway = false, point = -1}: {places: readonly Place[]; current: number; putAway?: boolean; point?: number}) {
  return <nav className="ln-places" data-part="places" aria-label="Places">
    {places.map(({to, label, count, onClick}, i) => <Link key={label} to={to} className="ln-place" data-part="place" data-point={i === point || undefined} data-away={i === 3 && putAway || undefined} aria-current={i === current ? 'page' : undefined}
      aria-label={count ? `${label}, ${count} due` : undefined} onClick={onClick}>
      <svg className="ln-place-dot" data-part="place-dot" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        {i === current && <circle className="ln-place-ring" cx="8" cy="8" r="6.6" fill="none" strokeWidth="2"/>}
        <circle className="ln-place-core" cx="8" cy="8" r={i === 3 && putAway ? 4.5 : 2.6}/>
      </svg>
      <svg className="ln-place-sign" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{SIGNS[i]}</svg>
      <span className="ln-place-words">{label}</span></Link>)}
  </nav>;
}
