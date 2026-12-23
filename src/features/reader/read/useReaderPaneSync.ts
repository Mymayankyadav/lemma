import {useEffect, type RefObject} from 'react';

const pending = new WeakMap<HTMLElement, number>();
const reflections = new WeakSet<Event>();

/** The session, chrome and sync listeners must agree about the same native event. */
export function isReflectedScroll(event: Event) {
  if (event.type !== 'scroll' || !(event.target instanceof HTMLElement)) return false;
  if (reflections.has(event)) return true;
  const expected = pending.get(event.target);
  if (expected === undefined) return false;
  pending.delete(event.target);
  // A real movement can overtake a pending scroll before the browser delivers it.
  if (event.target.scrollTop !== expected) return false;
  reflections.add(event);
  return true;
}

/** Keep the displayed PDF page and the section at the same reading fraction. */
export function useReaderPaneSync(
  text: RefObject<HTMLElement | null>, original: RefObject<HTMLElement | null>, enabled: boolean, paused: boolean,
) {
  useEffect(() => {
    const left = text.current, right = original.current;
    if (!enabled || paused || !left || !right) return;
    const sync = (event: Event, source: HTMLElement, target: HTMLElement) => {
      if (isReflectedScroll(event)) return;
      const distance = source.scrollHeight - source.clientHeight;
      const targetDistance = target.scrollHeight - target.clientHeight;
      if (distance <= 0 || targetDistance <= 0) return;
      const before = target.scrollTop;
      target.scrollTop = Math.max(0, Math.min(1, source.scrollTop / distance)) * targetDistance;
      // Remember the browser's actual (possibly rounded) value until scroll delivery.
      if (target.scrollTop !== before) pending.set(target, target.scrollTop);
    };
    const fromText = (event: Event) => sync(event, left, right);
    const fromOriginal = (event: Event) => sync(event, right, left);
    left.addEventListener('scroll', fromText, {passive: true});
    right.addEventListener('scroll', fromOriginal, {passive: true});
    return () => {
      pending.delete(left);
      pending.delete(right);
      left.removeEventListener('scroll', fromText);
      right.removeEventListener('scroll', fromOriginal);
    };
  }, [text, original, enabled, paused]);
}
