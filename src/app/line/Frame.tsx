import {isValidElement, useMemo} from 'react';
import {useNavigate} from 'react-router';
import {focusClock, useNow} from '../v7/focus';
import {useSessionNumber} from './frameState';
import type {StudyEntryRecord} from '../../data/study/contract';
import type {MouseEvent, ReactNode} from 'react';
import {useLocation} from 'react-router';
import {GoalsRoute} from '../../features/habits/entry';
import {Places, type Place} from '../../ui/line';
import {usePoint} from '../../features/point/usePoint';
import {useLineSeat, useSeatWidth, seatSpace} from './seat';
import BarHost from './BarHost';
import {useLineFrameRequest} from './frameState';
import {LINE_PLACES, lineFrameHidden, linePlaceFor} from './places';
import {WaySource,useVisit} from '../../features/search/line/useWays';
import './frame.css';

/** OS-L109 · the frame around every page: the bar and the four places, at the foot of a phone and in one row on a wide
 *  screen (frame.css). `openWeb` opens Lemma's own browser in the Android app; the website keeps the page. */
export default function LineFrame({capture, session, openWeb}: {capture?: ReactNode; session?: ReactNode; openWeb?: () => void}) {
  const {pathname} = useLocation(), {placeholder, bar = true, places = true, subject, assistant, web: showWeb} = useLineFrameRequest();
  const point = usePoint(), seat = useLineSeat();
  useVisit();
  useFocusNumber(session, pathname !== '/' && bar && !lineFrameHidden(pathname));
  useSeatWidth(seat,bar && !lineFrameHidden(pathname));
  if (lineFrameHidden(pathname)) return session ? <div className="ln-session ln-session-alone">{session}</div> : null;
  const web = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    openWeb?.();
  };
  const row: readonly Place[] = LINE_PLACES.map((place,i)=>({...place,onClick:event=>{
    point.acknowledge(i);
    if (place.to==='/browser' && openWeb) web(event);
  }}));
  return <aside className="ln-frame" data-part="frame" aria-label="App controls" data-page={pathname === '/' ? 'today' : undefined}>
    <WaySource openWeb={openWeb}>
    <GoalsRoute/>
    {session && <div className="ln-session">{session}</div>}
    {(bar || places) && <div className="ln-frame-foot" data-part="frame-foot">
      {bar && <BarHost web={showWeb} subject={subject} asking={!!assistant} assistant={assistant} aside={seat && seatSpace(seat) ? {size:seat.size,pages:seat.pages,button:<span aria-hidden="true"/>} : undefined} placeholder={placeholder} end={capture}/>}
      {places && <Places places={row} point={point.target} putAway={!!seat?.putAway && seat.pages>0} current={showWeb ? 3 : linePlaceFor(pathname)}/>}
    </div>}
    </WaySource>
  </aside>;
}

/** Use the exact entry that the shell has already scoped to this account. */
function useFocusNumber(session: ReactNode, enabled: boolean) {
  const entry = enabled && isValidElement<{entry?: StudyEntryRecord}>(session) ? session.props.entry : undefined;
  const navigate = useNavigate();
  const now = useNow(entry ? 1000 : null);
  useSessionNumber(useMemo(() => {
    if (!entry) return;
    const timer = focusClock(entry,now);
    if (timer.mode === 'remaining' && timer.seconds <= 0) return;
    const minutes = Math.floor(timer.seconds/60);
    const status = entry.status === 'paused' ? 'paused' : 'running';
    return {
      text:timer.label, tone:'brick' as const, onOpen:() => { void navigate('/focus'); },
      spoken:'Focus is ' + status + ', ' + minutes + (minutes === 1 ? ' minute' : ' minutes') +
        (timer.mode === 'remaining' ? ' left' : '') + '. Open it',
    };
  }, [entry,now,navigate]));
}
