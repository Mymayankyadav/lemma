import type {MouseEvent} from 'react';

type OpenBesideHandler = (url: URL, source: HTMLAnchorElement) => boolean;

/** Give the shared handler first refusal on ordinary clicks; the anchor is the new-tab fallback. */
export function openBeside(href: string, handler?: OpenBesideHandler) {
  function activate(event: MouseEvent<HTMLAnchorElement>) {
    if (!handler || event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const source = event.currentTarget;
    const url = new URL(source.href);
    if (url.origin !== source.ownerDocument.location.origin && handler(url, source)) event.preventDefault();
  }
  return {href, target: '_blank', rel: 'noopener noreferrer', onClick: activate};
}
