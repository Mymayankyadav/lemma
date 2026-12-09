import {useEffect, type RefObject} from 'react';

/** Keep the displayed PDF page and the section at the same reading fraction. */
export function useReaderPaneSync(
  text: RefObject<HTMLElement | null>, original: RefObject<HTMLElement | null>, enabled: boolean, paused: boolean,
) {
  useEffect(() => {
    const left = text.current, right = original.current;
    if (!enabled || paused || !left || !right) return;
    let updating: HTMLElement | null = null;
    let release = 0;
    const sync = (source: HTMLElement, target: HTMLElement) => {
      if (source === updating) return;
      const distance = source.scrollHeight - source.clientHeight;
      const targetDistance = target.scrollHeight - target.clientHeight;
      if (distance <= 0 || targetDistance <= 0) return;
      updating?.removeAttribute('data-reader-sync-scroll');
      updating = target;
      target.setAttribute('data-reader-sync-scroll', '');
      target.scrollTop = Math.max(0, Math.min(1, source.scrollTop / distance)) * targetDistance;
      cancelAnimationFrame(release);
      release = requestAnimationFrame(() => {updating?.removeAttribute('data-reader-sync-scroll'); updating = null;});
    };
    const fromText = () => sync(left, right), fromOriginal = () => sync(right, left);
    left.addEventListener('scroll', fromText, {passive: true});
    right.addEventListener('scroll', fromOriginal, {passive: true});
    return () => {
      cancelAnimationFrame(release);
      updating?.removeAttribute('data-reader-sync-scroll');
      left.removeEventListener('scroll', fromText);
      right.removeEventListener('scroll', fromOriginal);
    };
  }, [text, original, enabled, paused]);
}
