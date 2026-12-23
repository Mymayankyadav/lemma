import type {MouseEvent} from 'react';
import {Link} from 'react-router';

export type Place = {to: string; label: string; count?: number; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void};

/** OS-L109 · the places row under the bar. The current place has a ringed dot, more weight and `aria-current`. */
export function Places({places, current}: {places: readonly Place[]; current: number}) {
  return <nav className="ln-places" aria-label="Places">
    {places.map(({to, label, count, onClick}, i) => <Link key={label} to={to} className="ln-place" aria-current={i === current ? 'page' : undefined}
      aria-label={count ? `${label}, ${count} due` : undefined} onClick={onClick}>
      <svg className="ln-place-dot" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        {i === current && <circle className="ln-place-ring" cx="8" cy="8" r="6.6" fill="none" strokeWidth="2"/>}
        <circle className="ln-place-core" cx="8" cy="8" r="2.6"/>
      </svg>{label}</Link>)}
  </nav>;
}
