import {useSyncExternalStore} from 'react';
import {X} from 'lucide-react';
import {isIPadBrowser} from '../../platform/ipad';
import {Dock} from '../../ui/v7/Dock';
import './popout.css';

export const IPAD_HINT_KEY = 'lemma.popout.ipad-link-hint';
let dismissedInSession = false;
const dismissalChanged = 'lemma:ipad-link-hint-dismissed';

function dismissed() {
  try {return dismissedInSession || localStorage.getItem(IPAD_HINT_KEY) === '1';}
  catch {return dismissedInSession;}
}

function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === IPAD_HINT_KEY || event.key === null) notify();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(dismissalChanged, notify);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(dismissalChanged, notify);
  };
}

export function IPadLinkHint({floating = false}: {floating?: boolean}) {
  const closed = useSyncExternalStore(subscribe, dismissed, () => false);
  if (closed || !isIPadBrowser(window.navigator)) return null;
  const hint = <>
    <p>Drag a link to the side of the screen to read it next to Lemma</p>
    <button type="button" className="v7-icon-button" aria-label="Dismiss link hint" onClick={() => {
      try {localStorage.setItem(IPAD_HINT_KEY, '1');} catch {dismissedInSession = true;}
      window.dispatchEvent(new Event(dismissalChanged));
    }}><X size={18} aria-hidden="true"/></button>
  </>;
  return floating ? <Dock className="lemma-ipad-link-hint fixed" role="note" data-floating="">{hint}</Dock>
    : <div className="lemma-ipad-link-hint" role="note">{hint}</div>;
}
