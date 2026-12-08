import {useId, useRef, useState} from 'react';
import {openBrowser} from '../../platform/browser';
import {recentSessionForMountedView} from '../../ui/v7/recentScope';
import {Sheet} from '../../ui/v8';
import './new-tab.css';

export default function NewBrowserTab({scope, onClose, returnTarget}: {
  scope: string;
  onClose: () => void;
  returnTarget: () => HTMLElement | null;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const opening = useRef(false);
  const errorId = useId();

  async function submit() {
    if (opening.current || scope !== recentSessionForMountedView()) return;
    opening.current = true;
    setBusy(true);
    setError('');
    try {
      // The installed bridge cannot create a tab atomically. Its URL launcher
      // reuses the selected tab at capacity; resume without navigating that page.
      const result = await openBrowser();
      if (scope !== recentSessionForMountedView()) return;
      if (result === 'opened') onClose();
      else setError('Could not open Lemma Browser. Try again.');
    } finally {
      opening.current = false;
      setBusy(false);
    }
  }

  return <Sheet open title="New tab" onClose={onClose} returnTarget={returnTarget}
    primary={{label: busy ? 'Opening…' : 'Open Lemma Browser', disabled: busy, onClick: () => {void submit();}}}>
    <div className="workspace-new-tab">
      <p>In Lemma Browser, open Tabs and choose New tab.</p>
      <p>Your current page stays open. If all 24 tabs are in use, close a tab first.</p>
      {error && <p role="alert" id={errorId}>{error}</p>}
    </div>
  </Sheet>;
}
