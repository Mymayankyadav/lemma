import type { ReadingSection, SectionIndex } from '../shared/readingModel';
import LibraryPreparationLink from '../library/LibraryPreparationLink';
import { sessionWrites } from './activity';
import type { ReadAlong } from './useReadAlong';

export default function ReadAlongPanel({ sharing, index, section }: { sharing: ReadAlong; index: SectionIndex; section: ReadingSection }) {
  const { handoff, phase, busy } = sharing;
  const following = index.byId.get(handoff?.sectionId ?? '') ?? section;
  const writes = handoff ? sessionWrites(sharing.activity, handoff.id, index) : [];
  let status = 'Read along in your Claude chat.';
  if (busy === 'start') status = 'Starting read-along…';
  else if (sharing.restoring) status = 'Checking sharing…';
  else if (phase === 'waiting') status = 'Waiting for Claude';
  else if (phase === 'listening') status = 'Claude is reading with you';
  else if (phase === 'stopped') status = 'Sharing stopped';
  else if (phase === 'expired') status = 'Sharing expired';
  return <div className="reader-sharing">
    <p className="reader-sharing-status" role="status" data-connected={phase === 'listening' || undefined}>{status}</p>
    {sharing.code && sharing.canStop && <p className="reader-support">Code <code>{sharing.code}</code></p>}
    {phase === 'waiting' && <p>Send the prefilled message in Claude to attach your chat to this book.</p>}
    {phase === 'listening' && <div className="reader-following">
      <p>Following you at</p>
      <strong>{following.label && `${following.label} · `}{following.title}</strong>
    </div>}
    {handoff && phase !== 'waiting' && <div className="reader-session-writes">
      <h3>Written in this session</h3>
      {sharing.activityError ? <p role="status">Could not load the session’s writes.</p> : writes.length === 0 ?
        <p className="reader-support">Nothing written yet.</p> : <ul>{writes.map(write => <li key={write.action}>
          <span>{write.labels.join(' · ')}</span>
          <button type="button" className="reader-text-button" disabled={sharing.undoing !== undefined}
            aria-label={`Undo ${write.labels.join(' and ')}`} onClick={() => { void sharing.undo(write.action); }}>
            {sharing.undoing === write.action ? 'Undoing…' : 'Undo'}
          </button>
        </li>)}</ul>}
      <LibraryPreparationLink book={handoff.sourceId}/>
    </div>}
    {sharing.error && <p role="alert">{sharing.error}</p>}
    {sharing.refreshError && <p role="status">Could not refresh sharing. <button type="button" className="reader-text-button" onClick={sharing.retry}>Try again</button></p>}
    <div className="reader-sharing-actions">
      {sharing.canStart ? <button type="button" className="reader-control reader-ask-primary" disabled={!!busy}
        onClick={() => { void sharing.start(); }}>{phase ? 'Start a new session' : 'Start sharing'}</button> :
        sharing.chatUrl ? <a href={sharing.chatUrl} className="reader-control reader-ask-primary" target="_blank" rel="noreferrer"
          onClick={event => { if (!event.metaKey && !event.ctrlKey) { event.preventDefault(); void sharing.openChat(); } }}>Open the chat</a> :
          <button type="button" className="reader-control reader-ask-primary" disabled={!!busy || sharing.restoring}
            onClick={() => { void sharing.openChat(); }}>Open the chat</button>}
      {sharing.canStop && <button type="button" className="reader-control reader-stop-sharing" disabled={!!busy}
        onClick={() => { void sharing.stop(); }}>{busy === 'stop' ? 'Stopping…' : 'Stop sharing'}</button>}
    </div>
  </div>;
}
