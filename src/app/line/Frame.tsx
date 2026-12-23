import type {MouseEvent, ReactNode} from 'react';
import {useLocation} from 'react-router';
import {GoalsRoute} from '../../features/habits/entry';
import {Places, type Place} from '../../ui/line';
import BarHost from './BarHost';
import {useLineFrameRequest} from './frameState';
import {LINE_PLACES, lineFrameHidden, linePlaceFor} from './places';
import './frame.css';

/** OS-L109 · the frame around every page: the bar and the four places, at the foot of a phone and in one row on a wide
 *  screen (frame.css). `openWeb` opens Lemma's own browser in the Android app; the website keeps the page. */
export default function LineFrame({capture, session, openWeb}: {capture?: ReactNode; session?: ReactNode; openWeb?: () => void}) {
  const {pathname} = useLocation(), {placeholder, bar = true, places = true} = useLineFrameRequest();
  if (lineFrameHidden(pathname)) return session ? <div className="ln-session ln-session-alone">{session}</div> : null;
  const web = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    openWeb?.();
  };
  const row: readonly Place[] = openWeb ? LINE_PLACES.map(place => place.to === '/browser' ? {...place, onClick: web} : place) : LINE_PLACES;
  return <aside className="ln-frame" data-part="frame" aria-label="App controls" data-page={pathname === '/' ? 'today' : undefined}>
    <GoalsRoute/>
    {session && <div className="ln-session">{session}</div>}
    {(bar || places) && <div className="ln-frame-foot" data-part="frame-foot">
      {bar && <BarHost placeholder={placeholder} end={capture}/>}
      {places && <Places places={row} current={linePlaceFor(pathname)}/>}
    </div>}
  </aside>;
}
