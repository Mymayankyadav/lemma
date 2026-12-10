import {useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent, type PointerEvent} from 'react';
import WorkspaceSearchSheet from '../../app/v7/SearchSheet';
import BrowserSearch from '../browser-hub/Search';
import {searchAddress} from './intent';
import {isFlagOn} from '../../flags';
import {browserAvailable, canObserveBrowserPeekState} from '../../platform/browser';
import {Button} from '../../ui/v7/Controls';
import {Sheet} from '../../ui/v7/Sheet';
import {recentSession, subscribeRecentSession} from '../../ui/v7/recentScope';
import {openMiniBrowser, useMiniBrowserAvailable} from '../mini/browser';

export type SearchProps = ComponentProps<typeof WorkspaceSearchSheet> & {browserDestination?: boolean};
/** The lazy SearchSheet entry retains the workspace search and adds native web actions. */
export default function SearchSheet(props: SearchProps) {
  const scope = useSyncExternalStore(subscribeRecentSession, recentSession, recentSession);
  const openedScope = useRef(scope);
  return <MiniBrowserSearchSession key={scope} {...props} scope={scope}
    initial={openedScope.current === scope ? props.initial : undefined}/>;
}

function MiniBrowserSearchSession({scope, browserDestination, ...props}: SearchProps & {scope: string}) {
  const SearchBody = browserDestination ? BrowserSearch : WorkspaceSearchSheet;
  const miniAvailable = useMiniBrowserAvailable();
  // The Lemma bar handles typed result actions without the legacy DOM adapter.
  const legacyMini = !isFlagOn('universalSearch') && isFlagOn('miniBrowser');
  const enabled = legacyMini && (miniAvailable || browserAvailable());
  const host = useRef<HTMLDivElement>(null), mounted = useRef(false), opening = useRef(false);
  const press = useRef<{timer: number; x: number; y: number; target: HTMLElement; url: string} | null>(null);
  const suppressClick = useRef<HTMLElement | null>(null);
  const [menu, setMenu] = useState<{url: string; opener: HTMLElement} | null>(null);
  const [error, setError] = useState(false);
  const current = () => mounted.current && scope === recentSession();
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; cancelPress(); };
  }, []);

  function result(target: Element | null): {url: string; opener: HTMLElement} | null {
    const item = target?.closest<HTMLElement>('[data-web-url], a[href]');
    if (!item || !host.current?.contains(item)) return null;
    const webResult = item.dataset.webUrl;
    const address = searchAddress(webResult ?? item.getAttribute('href') ?? '');
    if (!address) return null;
    const url = new URL(address);
    if (url.username || url.password || (!webResult && url.origin === window.location.origin)) return null;
    return {url: url.href, opener: item};
  }

  async function open(url: string, explicitMini = false) {
    if (!current() || opening.current) return;
    opening.current = true;
    suppressClick.current = null;
    setError(false);
    setMenu(null);
    try {
      const outcome = await openMiniBrowser({url, from: 'search', ...(explicitMini ? {mode: 'float' as const} : {})});
      if (current() && (outcome === 'failed' || outcome === 'unsupported')) setError(true);
    } finally { opening.current = false; }
  }

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && event.target instanceof HTMLInputElement && event.target.matches('[role="combobox"]')) {
      setMenu(null); cancelPress(); suppressClick.current = null;
    }
    if (!enabled || event.defaultPrevented || event.key !== 'Enter' || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let target = event.target instanceof Element ? event.target : null;
    if (target?.matches('[role="combobox"]')) {
      const id = target.getAttribute('aria-activedescendant');
      target = id ? document.getElementById(id) : null;
    }
    const picked = result(target);
    if (!picked) return;
    event.preventDefault();
    event.stopPropagation();
    void open(picked.url, event.altKey);
  }

  function startPress(event: PointerEvent<HTMLDivElement>) {
    cancelPress();
    suppressClick.current = null;
    if (!enabled || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const picked = result(event.target instanceof Element ? event.target : null);
    if (!picked) return;
    const timer = window.setTimeout(() => {
      press.current = null;
      if (!current()) return;
      suppressClick.current = picked.opener;
      setMenu(picked);
    }, 500);
    press.current = {timer, x: event.clientX, y: event.clientY, target: picked.opener, url: picked.url};
  }

  // Keep the Search field mounted while a peek-only host confirms its mini capability.
  if (!legacyMini || (!enabled && !canObserveBrowserPeekState())) return <SearchBody {...props}/>;
  return <div ref={host} style={{display: 'contents'}} data-mini-browser-from="search"
    onChange={event => {
      if (event.target instanceof HTMLInputElement && event.target.matches('[role="combobox"]')) {
        setError(false);
      }
    }}
    onKeyDownCapture={keys} onPointerDownCapture={startPress}
    onPointerUpCapture={cancelPress} onPointerCancelCapture={cancelPress}
    onPointerLeave={cancelPress} onPointerMoveCapture={event => {
      const held = press.current;
      if (held && Math.hypot(event.clientX - held.x, event.clientY - held.y) > 10) cancelPress();
    }}
    onContextMenuCapture={event => {
      if (!enabled) return;
      const picked = result(event.target instanceof Element ? event.target : null);
      if (!picked || !current()) return;
      event.preventDefault(); cancelPress(); setMenu(picked);
    }}
    onClickCapture={event => {
      if (!enabled) return;
      const target = event.target;
      if (target instanceof Node && suppressClick.current?.contains(target)) {
        event.preventDefault(); event.stopPropagation(); suppressClick.current = null;
        return;
      }
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const picked = result(target instanceof Element ? target : null);
      if (!picked) return;
      event.preventDefault(); event.stopPropagation();
      void open(picked.url);
    }}>
    <SearchBody {...props} onMiniBrowserOpen={enabled ? open : undefined}/>
    {enabled && error && <p className="v7-alert" role="alert">Couldn’t open Lemma’s browser. Try again.</p>}
    <Sheet open={enabled && menu !== null} title="Web result" onClose={() => {suppressClick.current = null; setMenu(null);}} returnTarget={() => menu?.opener ?? null}>
      {menu && <><p style={{overflowWrap: 'anywhere'}}>{menu.url}</p>
        <Button onClick={() => { void open(menu.url, true); }} aria-keyshortcuts="Alt+Enter">Open in mini browser</Button></>}
    </Sheet>
  </div>;
}
