import {useState} from 'react';
import {X} from 'lucide-react';
import {isIPadBrowser} from '../../platform/ipad';
import './popout.css';

export const IPAD_HINT_KEY = 'lemma.popout.ipad-link-hint';
let dismissedInSession = false;

function dismissed() {
  try {return dismissedInSession || localStorage.getItem(IPAD_HINT_KEY) === '1';}
  catch {return dismissedInSession;}
}

export function IPadLinkHint({floating = false}: {floating?: boolean}) {
  const [closed, setClosed] = useState(dismissed);
  if (closed || !isIPadBrowser(window.navigator)) return null;
  return <div className="lemma-ipad-link-hint" role="note" data-floating={floating || undefined}>
    <p>Drag a link to the side of the screen to read it next to Lemma</p>
    <button type="button" className="v7-icon-button" aria-label="Dismiss link hint" onClick={() => {
      dismissedInSession = true;
      try {localStorage.setItem(IPAD_HINT_KEY, '1');} catch {/* Keep the dismissal for this session. */}
      setClosed(true);
    }}><X size={18} aria-hidden="true"/></button>
  </div>;
}
