import type {MouseEvent} from 'react';
import {externalLink, openBeside as openBesideWindow, popOutEnabled} from '../popout/browser';
import {recentSessionForMountedView} from '../../ui/v7/recentScope';

/** Use the shared desktop handler when enabled and keep the anchor as the new-tab fallback. */
export function openBeside(href: string) {
  const scope = recentSessionForMountedView();
  const current = () => scope === recentSessionForMountedView();
  function activate(event: MouseEvent<HTMLAnchorElement>) {
    const source = event.currentTarget;
    const win = source.ownerDocument.defaultView;
    if (!win || !popOutEnabled()) return;
    const target = externalLink(event, win.location.origin);
    if (!target) return;
    // This link owns the shared-handler attempt, including when the popup is unavailable.
    event.stopPropagation();
    if (!current() || openBesideWindow(win, target.url, source, current)) event.preventDefault();
  }
  return {href, target: '_blank', rel: 'noopener noreferrer', onClick: activate};
}
