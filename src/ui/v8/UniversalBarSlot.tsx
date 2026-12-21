import {Globe, Search, Sparkles} from 'lucide-react';
import {createContext, useContext, type ReactNode} from 'react';
import './components.css';

export interface UniversalBarIntent {
  kind: 'search' | 'web' | 'ask-claude';
  query?: string;
}

export type UniversalBarOpener = (intent: UniversalBarIntent, trigger: HTMLButtonElement) => void;

const UniversalBarContext = createContext<UniversalBarOpener | undefined>(undefined);

export function UniversalBarProvider({onOpen, fallbackOpen, children}: {
  onOpen?: UniversalBarOpener;
  fallbackOpen?: UniversalBarOpener;
  children: ReactNode;
}) {
  const inherited = useContext(UniversalBarContext);
  return <UniversalBarContext.Provider value={onOpen ?? fallbackOpen ?? inherited}>{children}</UniversalBarContext.Provider>;
}

export function UniversalBarSlot({placeholder = 'Search or ask Lemma…', command = '⌘ K'}: {
  placeholder?: string;
  command?: ReactNode;
}) {
  const open = useContext(UniversalBarContext);
  return <button type="button" className="v8-control v8-universal-bar" disabled={!open} aria-haspopup="dialog"
    aria-keyshortcuts="Control+K Meta+K" onClick={event => open?.({kind: 'search'}, event.currentTarget)}
    onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        event.stopPropagation();
        open?.({kind: 'search'}, event.currentTarget);
      }
    }}>
    <span className="v8-icon" aria-hidden="true"><Search /></span>
    <span className="v8-universal-placeholder">{placeholder}</span>
    <span className="v8-universal-command" aria-hidden="true">{command}</span>
  </button>;
}

export function NoResults({query,onCapture}: {query: string; onCapture?: () => void}) {
  const open = useContext(UniversalBarContext);
  return <div className="v8-no-results">
    <p className="v8-no-results-title" role="status">No results</p>
    {onCapture?<button type="button" className="v8-control v8-action-button" onClick={onCapture}>
      Capture this as a note
    </button>:<div className="v8-no-results-actions">
      <button type="button" className="v8-control v8-action-button" disabled={!open}
        onClick={event => open?.({kind: 'web', query}, event.currentTarget)}>
        <span className="v8-icon" aria-hidden="true"><Globe /></span>
        <span>Search the web for “{query}”</span>
      </button>
      <button type="button" className="v8-control v8-action-button" disabled={!open}
        onClick={event => open?.({kind: 'ask-claude', query}, event.currentTarget)}>
        <span className="v8-icon" aria-hidden="true"><Sparkles /></span>
        Ask Claude
      </button>
    </div>}
  </div>;
}
