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
  const newNote = <button ref={opener} type="button" className={v12 ? 'v12-btn v12-primary' : 'v8-control v8-action-button v8-primary'} disabled={!enabled}
    onClick={() => setEditing(scope)}><Plus aria-hidden="true"/>New note</button>;
  // V12 (frame more-notebook): "Notebook" over "More" with Notebook actions; the intro and New note share a row, each
  // note is a panel, and Back to More closes the page.
  if (v12) return <main id="main-content" className="v7-page workspace-notebook workspace-notebook-v12">
    <AppBar title="Notebook" eyebrow="More" onBack={goBack} menuLabel="Notebook actions" menu={[
      {label: 'New note', onClick: () => { if (enabled) setEditing(scope); }},
      ...(isFlagOn('padLocal') ? [{label: 'Open device Pad', onClick: () => { window.location.hash = '/pad'; }}] : []),
      {label: 'Back to More', onClick: () => { window.location.hash = '/more'; }},
    ]}/>
    <div className="v12-body">
      <div className="v12-intro"><p className="v12-support">Your quick notes</p>{newNote}</div>
      {notes.isPending && enabled && <Skeleton rows={3} label="Loading notes…"/>}
      {notes.isError && <Banner kind="error" title="Notes could not be loaded" onRetry={() => {void notes.refetch();}}/>}
      {notes.data?.items.length === 0 && <p className="v12-support">No quick notes yet. Add a note to keep it here.</p>}
      {notes.data && <ul className="v12-plain workspace-notebook-v12-notes">{notes.data.items.map(note => {
        const [first, ...rest] = note.body.trim().split('\n');
        const title = first && first.length <= 100 ? first : 'Quick note';
        const body = title === 'Quick note' ? note.body : rest.join('\n');
        return <li key={note.id}><article className="v12-card">
          <h2 className="v12-section-title">{title}</h2>
          {body && <p>{body}</p>}
          {!!note.attachments.length && <p className="v12-support">{attachmentSummary(note.attachments)}</p>}
        </article></li>;
      })}</ul>}
      {notes.data && notes.data.total > notes.data.items.length && <p className="v12-support">Showing your latest {notes.data.items.length} quick notes.</p>}
      <div className="v12-actions-row"><Link to="/more" className="v12-btn v12-secondary">Back to More</Link></div>
    </div>
    {editing === scope && <LazyOverlay key={scope} title="New note" source={capture} onClose={close}
      returnTarget={() => opener.current} bodyProps={{onClose: close}}/>}
  </main>;
  return <main id="main-content" className="v7-page workspace-notebook">
    <div className="workspace-notebook-heading">
      {/* V12 (frame more-notebook): a detail screen under More. */}
      <AppBar title="Notebook"/>
      {newNote}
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
