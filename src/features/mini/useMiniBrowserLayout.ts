import {useEffect, type RefObject} from 'react';
import {isFlagOn} from '../../flags';
import './mini-layout.css';

/** A24 resizes the WebView itself; never subtract the browser's size again. */
export function useMiniBrowserLayout(root: RefObject<HTMLElement | null>): void {
  const enabled = isFlagOn('miniBrowser');
  useEffect(() => {
    const host = root.current;
    if (!enabled || !host) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const value = getComputedStyle(host).getPropertyValue('--lemma-peek').trim();
        const docked = value === 'dock-bottom' || value === 'dock-side';
        if (docked) host.dataset.lemmaPeek = value;
        else delete host.dataset.lemmaPeek;
        if (!docked) return;
        const focused = document.activeElement;
        if (!(focused instanceof HTMLElement) || focused === document.body ||
            (!host.contains(focused) && !focused.closest('dialog[open]'))) return;
        const rect = focused.getBoundingClientRect(), viewport = window.visualViewport;
        const top = viewport?.offsetTop ?? 0, left = viewport?.offsetLeft ?? 0;
        const bottom = top + (viewport?.height ?? window.innerHeight);
        const right = left + (viewport?.width ?? window.innerWidth);
        if (rect.top < top || rect.bottom > bottom || rect.left < left || rect.right > right) {
          focused.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
        }
      });
    };
    // Native hosts update --lemma-peek on the document before/after a frame resize.
    const observer = new MutationObserver(update);
    for (const node of new Set([document.documentElement, document.body, host])) {
      observer.observe(node, {attributes: true, attributeFilter: ['style', 'class']});
    }
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
      cancelAnimationFrame(frame);
      delete host.dataset.lemmaPeek;
    };
  }, [enabled, root]);
}
