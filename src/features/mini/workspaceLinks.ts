import type {MouseEvent} from 'react';
import {isFlagOn} from '../../flags';
import {browserAvailable, openBrowser} from '../../platform/browser';
import {toast} from '../../ui/Toast';
import {recentSessionForMountedView} from '../../ui/v7/recentScope';
import {miniBrowserAvailable, openMiniBrowser} from './browser';

type LinkSource = 'tutor' | 'reader' | 'money' | 'search' | 'other';
const sources = new Set<string>(['tutor', 'reader', 'money', 'search', 'other']);

/** The shell and the standalone Reader/Pad use the same native-link policy. */
export function handleWorkspaceBrowserLink(event: MouseEvent<HTMLElement>, options: {
  scope: string; from: LinkSource; nestedOnly?: boolean; miniOnly?: boolean;
}): void {
  const mini = isFlagOn('miniBrowser');
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      (!mini && (options.miniOnly || !isFlagOn('browserLinks')))) return;
  const target = event.target instanceof Element ? event.target : event.target instanceof Node ? event.target.parentElement : null;
  const link = target?.closest('a[href]');
  if (!link || link.hasAttribute('download')) return;
  // Rich text can contain anchors inside router cards. Intercept those in capture.
  if (options.nestedOnly && !link.parentElement?.closest('a[href]')) return;
  let url: URL;
  try { url = new URL(link.getAttribute('href')!, link.baseURI); } catch { return; }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin === window.location.origin ||
      !(mini && miniBrowserAvailable()) && !browserAvailable()) return;
  event.preventDefault();
  if (options.scope !== recentSessionForMountedView()) return;
  const marked = link.closest('[data-mini-browser-from]')?.getAttribute('data-mini-browser-from');
  const from = marked && sources.has(marked) ? marked as LinkSource : options.from;
  const attributes = ['target', 'rel', 'referrerpolicy'].map(name => [name, link.getAttribute(name)] as const);
  void (mini ? openMiniBrowser({url: url.href, from}) : openBrowser(url.href)).then(result => {
    if (result === 'opened' || result === 'cancelled' || options.scope !== recentSessionForMountedView()) return;
    if (result === 'unsupported') {
      // Preserve normal web navigation on older hosts without replaying a card's
      // handlers or entering delegation a second time. Refusals never come here.
      const fallback = document.createElement('a');
      fallback.href = url.href;
      fallback.hidden = true;
      for (const [name, value] of attributes) if (value !== null) fallback.setAttribute(name, value);
      try { document.body.append(fallback); fallback.click(); return; }
      catch { /* Display the retry message if normal navigation could not start. */ }
      finally { fallback.remove(); }
    }
    toast('Could not open Lemma’s browser. Try again.', {tone: 'danger'});
  });
}
