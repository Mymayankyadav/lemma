import {useQuery} from '@tanstack/react-query';
import {ArrowLeft, BookOpen, Plus} from 'lucide-react';
import {useRef, useState, useSyncExternalStore} from 'react';
import {Link} from 'react-router';
import {createLazyModule} from '../../app/lazyModule';
import LazyOverlay from '../../app/v7/LazyOverlay';
import {authOwner} from '../../data/authBoundary';
import {getMode} from '../../data/mode';
import {getQuickCaptureApi} from '../../data/quick-captures';
import {attachmentSummary} from '../../data/quick-captures/model';
import {recentSession, subscribeRecentSession} from '../../ui/v7/recentScope';
import {AppBar, Banner, Skeleton} from '../../ui/v8';
import {isFlagOn} from '../../flags';
import './notebook.css';
import {v12On} from '../../ui/v12/flag';
import {useDetailBack} from '../../app/v7/useDetailBack';

const capture = createLazyModule(() => import('../../app/v7/QuickCaptureSheet'));

/** The More overview reuses quick notes; the offline checkpoint Pad keeps its own route. */
export default function Notebook() {
  const scope = useSyncExternalStore(subscribeRecentSession, recentSession, recentSession);
  const v12 = v12On(), goBack = useDetailBack('/more');
  const [editing, setEditing] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const enabled = getMode() === 'demo' || !!authOwner();
  const notes = useQuery({
    queryKey: ['workspace-notebook', scope], enabled,
    queryFn: async () => {
      if (scope !== recentSession()) throw new Error('The signed-in account changed.');
      const result = await getQuickCaptureApi().listOpen(50);
      if (scope !== recentSession()) throw new Error('The signed-in account changed.');
      return result;
    },
  });
  function close() {
    setEditing(null);
    if (scope === recentSession()) void notes.refetch();
  }
  return <main id="main-content" className="v7-page workspace-notebook">
    <div className="workspace-notebook-heading">
      {/* V12 (frame more-notebook): a detail screen under More. */}
      <AppBar title="Notebook" eyebrow={v12 ? 'More' : undefined} onBack={v12 ? goBack : undefined}/>
      <button ref={opener} type="button" className="v8-control v8-action-button v8-primary" disabled={!enabled}
        onClick={() => setEditing(scope)}><Plus aria-hidden="true"/>New note</button>
    </div>
    <p className="workspace-notebook-intro">Your quick notes</p>
    {notes.isPending && enabled && <Skeleton rows={3} label="Loading notes…"/>}
    {notes.isError && <Banner kind="error" title="Notes could not be loaded" onRetry={() => {void notes.refetch();}}/>}
    {notes.data?.items.length === 0 && <p className="workspace-notebook-empty">No quick notes yet. Add a note to keep it here.</p>}
    {notes.data && <ul className="workspace-notebook-notes">{notes.data.items.map(note => {
      const [first, ...rest] = note.body.trim().split('\n');
      const title = first && first.length <= 100 ? first : 'Quick note';
      const body = title === 'Quick note' ? note.body : rest.join('\n');
      return <li key={note.id}><article className="workspace-notebook-note">
        <h2><BookOpen aria-hidden="true"/>{title}</h2>
        {body && <p>{body}</p>}
        {!!note.attachments.length && <p className="workspace-notebook-attachments">{attachmentSummary(note.attachments)}</p>}
      </article></li>;
    })}</ul>}
    {notes.data && notes.data.total > notes.data.items.length && <p>Showing your latest {notes.data.items.length} quick notes.</p>}
    <div className="workspace-notebook-links">
      <Link to="/more" className="v8-control v8-action-button"><ArrowLeft aria-hidden="true"/>Back to More</Link>
      {isFlagOn('padLocal') && <Link to="/pad" className="v8-control v8-action-button">Open device Pad</Link>}
    </div>
    {editing === scope && <LazyOverlay key={scope} title="New note" source={capture} onClose={close}
      returnTarget={() => opener.current} bodyProps={{onClose: close}}/>}
  </main>;
}
