import {Globe} from 'lucide-react';
import {useRef, type ComponentProps} from 'react';
import {OverlayFrame} from '../../app/v7/LazyOverlay';
import SearchSheet from '../../app/v7/SearchSheet';
import {webSearchUrl} from './webSearchUrl';

export default function BrowserSearch(props: ComponentProps<typeof SearchSheet>) {
  const search = useRef<HTMLDivElement>(null);

  function openWebSearch() {
    const input = search.current?.querySelector<HTMLInputElement>('input[role="combobox"]');
    const text = input?.value.trim();
    if (!text) {
      input?.focus();
      return;
    }
    window.open(webSearchUrl(text), '_blank', 'noopener,noreferrer');
  }

  return <OverlayFrame title="Search" footer={<button type="button" className="v8-control v8-action-button" onClick={openWebSearch}>
    <Globe className="browser-hub-icon" aria-hidden="true"/> Search the web
  </button>}>
    <div ref={search}><SearchSheet {...props}/></div>
  </OverlayFrame>;
}
