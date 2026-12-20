import {useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {Link, useLocation, useNavigate} from 'react-router';
import {createLazyModule} from '../../app/lazyModule';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import LazyOverlay from '../../app/v7/LazyOverlay';
import {v8WorkspaceNavigationEnabled} from '../../app/v7/routeKinds';
import {authOwner} from '../../data/authBoundary';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {recentSession, recentSessionForMountedView, subscribeRecentSession} from '../../ui/v7/recentScope';
import {quoteCaptureDraft} from './webDraft';

const quickNote = createLazyModule(() => import('../../app/v7/QuickCaptureSheet'));

function QuoteEditor({search}: {search: string}) {
  useSurfaceBeta();
  const navigate = useNavigate();
  const notebook = v8WorkspaceNavigationEnabled();
  const enabled = notebook || (isFlagOn('v7Shell') && isFlagOn('captureMenu'));
  const session = useSyncExternalStore(subscribeRecentSession, recentSession, recentSession);
  const [openedFor] = useState(recentSessionForMountedView);
  const signedIn = getMode() === 'demo' || !!authOwner();
  const draft = useMemo(() => quoteCaptureDraft(new URLSearchParams(search)), [search]);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {mounted.current = false;};
  }, []);
  function close() {
    if (mounted.current) void navigate(notebook ? '/more/notebook' : '/', {replace: true});
  }
  if (!enabled || !signedIn || session !== openedFor) {
    return <main id="main-content" className="v7-page"><h1>New note</h1>
      <p>{!enabled ? 'Quick notes are unavailable in this workspace.' : 'Reopen the capture link while signed in to your account.'}</p>
      <Link to="/">Back to Today</Link></main>;
  }
  return <LazyOverlay title="New note" source={quickNote} onClose={close}
    bodyProps={{onClose: close, initialBody: draft.body, captureNotice: draft.notice}}/>;
}

export default function NewQuoteNote() {
  const location = useLocation();
  return <QuoteEditor key={location.key} search={location.search}/>;
}
