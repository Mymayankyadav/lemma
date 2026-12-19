import type { ReadingSection, SectionIndex } from '../shared/readingModel';
import LibraryPreparationLink from '../library/LibraryPreparationLink';
import { recentBookWrites, sessionWrites } from './activity';
import type { ReadAlong } from './useReadAlong';

export default function ReadAlongPanel({ sharing, index, section }: { sharing: ReadAlong; index: SectionIndex; section: ReadingSection }) {
  const { handoff, phase, busy } = sharing;
  const following = index.byId.get(handoff?.sectionId ?? '') ?? section;
  const writes = handoff ? sessionWrites(sharing.activity, handoff.id, index) : [];
  const recent = handoff ? recentBookWrites(sharing.activity, handoff.id, index) : [];
  let status = 'Read along in your Claude chat.';
  if (busy === 'start') status = 'Starting read-along…';
  else if (sharing.restoring) status = 'Checking sharing…';
  else if (phase === 'waiting') status = 'Waiting for Claude';
  else if (phase === 'listening') status = 'Claude is reading with you';
  else if (phase === 'stopped') status = 'Sharing stopped';
  else if (phase === 'expired') status = 'Sharing expired';
  else if (sharing.needsEnable) status = 'Enable Reader access for your connector';
  return <div className="reader-sharing">
    <p className="reader-sharing-status" role="status" data-connected={phase === 'listening' || undefined}>{status}</p>
    {sharing.code && sharing.canStop && <p className="reader-support">Code <code>{sharing.code}</code></p>}
    {phase === 'waiting' && <p>Send the prefilled message in Claude to attach your chat to this book.</p>}
    {sharing.needsEnable && <p>This lets your Lemma connector read books in your account. Starting a session shares this book with your Claude chat.</p>}
    {phase === 'listening' && <div className="reader-following">
      <p>Following you at</p>
      <strong>{following.label && `${following.label} · `}{following.title}</strong>
    </div>}
    {handoff && phase !== 'waiting' && <div className="reader-session-writes">
      <h3>Book updates</h3>
      {sharing.activityError ? <p role="status">Could not load the session’s writes.</p> : sharing.activityLoading ?
        <p role="status">Loading book updates…</p> : writes.length + recent.length === 0 ?
        <p className="reader-support">Nothing written yet.</p> : <>
        {writes.length > 0 && <><h4>Written in this session</h4><ul aria-label="Writes from this chat">{writes.map(write => <li key={write.action}>
          <span>{write.labels.join(' · ')}</span>
          {write.undoable && <button type="button" className="reader-text-button" disabled={sharing.undoing !== undefined}
            aria-label={`Undo ${write.labels.join(' and ')}`} onClick={() => { void sharing.undo(write.action); }}>
            {sharing.undoing === write.action ? 'Undoing…' : 'Undo'}
          </button>}
        </li>)}</ul></>}
        {recent.length > 0 && <>
          <h4>Recent book updates</h4>
          <p className="reader-support">These updates may come from this chat or another Claude chat.</p>
          <ul aria-label="Recent book updates">{recent.map(write => <li key={write.action}><span>{write.labels.join(' · ')}</span></li>)}</ul>
        </>}
      </>}
      <LibraryPreparationLink book={handoff.sourceId}/>
    </div>}
    {sharing.error && <p role="alert">{sharing.error}</p>}
    {sharing.refreshError && <p role="status">Could not refresh sharing. <button type="button" className="reader-text-button" onClick={sharing.retry}>Try again</button></p>}
    <div className="reader-sharing-actions">
      {sharing.canStart ? <button type="button" className="reader-control reader-ask-primary" disabled={!!busy}
        onClick={() => { void (sharing.needsEnable ? sharing.enableAndStart() : sharing.start()); }}>
        {sharing.needsEnable ? 'Enable Reader and open Claude' : phase ? 'Start a new session' : 'Start sharing'}
      </button> :
        sharing.chatUrl ? <a href={sharing.chatUrl} className="reader-control reader-ask-primary" target="_blank" rel="noreferrer"
          onClick={event => { if (!event.metaKey && !event.ctrlKey && sharing.focusChat()) event.preventDefault(); }}>Open the chat</a> :
          <button type="button" className="reader-control reader-ask-primary" disabled={!!busy || sharing.restoring}
            onClick={() => { void sharing.openChat(); }}>Open the chat</button>}
      {sharing.canStop && <button type="button" className="reader-control reader-stop-sharing" disabled={!!busy}
        onClick={() => { void sharing.stop(); }}>{busy === 'stop' ? 'Stopping…' : 'Stop sharing'}</button>}
    </div>
  </div>;
}
