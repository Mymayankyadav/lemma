import {useId, useRef, useState} from 'react';
import {openBrowser} from '../../platform/browser';
import {recentSessionForMountedView} from '../../ui/v7/recentScope';
import {Sheet} from '../../ui/v8';
import {webSearchUrl} from './webSearchUrl';
import './new-tab.css';

function addressFor(value: string): string | null {
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(value);
  const isHost = /^(?:[\p{L}\d-]+\.)+[\p{L}\d-]+(?::\d+)?(?:[/?#]\S*)?$/iu.test(value);
  if (!hasScheme && !isHost) return webSearchUrl(value);
  try {
    const address = new URL(isHost ? `https://${value}` : value);
    return /^(https?):$/.test(address.protocol) && !address.username && !address.password ? address.href : null;
  } catch {
    return null;
  }
}

export default function NewBrowserTab({scope, onClose, returnTarget}: {
  scope: string;
  onClose: () => void;
  returnTarget: () => HTMLElement | null;
}) {
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const opening = useRef(false);
  const errorId = useId();

  async function submit() {
    const value = query.trim();
    if (!value || opening.current || scope !== recentSessionForMountedView()) return;
    const address = addressFor(value);
    if (!address) {
      setError('Enter a valid HTTP or HTTPS address.');
      return;
    }
    opening.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await openBrowser(address);
      if (scope !== recentSessionForMountedView()) return;
      if (result === 'opened') onClose();
      else setError('Could not open a new tab. Try again.');
    } finally {
      opening.current = false;
      setBusy(false);
    }
  }

  return <Sheet open title="New tab" onClose={onClose} returnTarget={returnTarget}
    primary={{label: busy ? 'Opening…' : 'Open tab', disabled: busy || !query.trim(), onClick: () => {void submit();}}}>
    <form className="workspace-new-tab" onSubmit={event => {event.preventDefault(); void submit();}}>
      <label>Search or enter an address
        <input className="v8-control" type="search" value={query} autoComplete="off" spellCheck={false} enterKeyHint="go"
          onChange={event => {setQuery(event.currentTarget.value); setError('');}}
          aria-describedby={error ? errorId : undefined}/>
      </label>
      {error && <p role="alert" id={errorId}>{error}</p>}
    </form>
  </Sheet>;
}
