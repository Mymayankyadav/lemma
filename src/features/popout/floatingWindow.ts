import {useEffect, useEffectEvent, useSyncExternalStore} from 'react';

export type FloatingView = 'Tutor' | 'Timer' | 'Reader Ask' | 'Note';
const windows = new Map<FloatingView, Window>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {listeners.delete(listener);};
}

export function trackFloatingWindow(view: FloatingView, popup: Window) {
  windows.set(view, popup);
  listeners.forEach(notify => notify());
  return () => {
    if (windows.get(view) !== popup) return;
    windows.delete(view);
    listeners.forEach(notify => notify());
  };
}

export function useFloatingWindow(view: FloatingView) {
  return useSyncExternalStore(subscribe, () => windows.get(view), () => undefined);
}

/** Poll in the visible window even if the window that owns the data is in a background tab. */
export function useFloatingPoll(popup: Window | undefined, interval: number | false, refresh: () => unknown) {
  const refreshVisible = useEffectEvent(refresh);
  useEffect(() => {
    if (!popup || interval === false) return;
    const doc = popup.document;
    const clearInterval = popup.clearInterval.bind(popup);
    const update = () => {if (doc.visibilityState !== 'hidden') void refreshVisible();};
    doc.addEventListener('visibilitychange', update);
    const timer = popup.setInterval(update, interval);
    return () => {
      clearInterval(timer);
      doc.removeEventListener('visibilitychange', update);
    };
  }, [popup, interval]);
}
