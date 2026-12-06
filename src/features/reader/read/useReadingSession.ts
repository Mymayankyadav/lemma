import {useLayoutEffect, useRef} from 'react';
import {
  captureReadingAnchor, POSITION_DEBOUNCE_MS, PROGRESS_FLUSH_MS, readingClock,
  restoreReadingAnchor, scrollToReadingTarget,
} from '../shared/readingPosition';
import type {ReadingAnchor, ReadingLayer, ReadingPosition, ProgressChange} from '../shared/readingModel';

type Options = {
  sectionId: string;
  layer: ReadingLayer;
  restore: ReadingAnchor | null;
  target?: string;
  page?: number;
  ready: boolean;
  trackTime: boolean;
  savePosition: (position: ReadingPosition) => Promise<void>;
  saveProgress: (change: ProgressChange) => Promise<void>;
  reportError: () => void;
};

export function useReadingSession(options: Options) {
  const scroller = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(options);
  latest.current = options;
  const session = useRef<{finish: () => void; changed: () => void; flush: () => void} | null>(null);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!options.ready || !element) return;
    if (options.target && scrollToReadingTarget(element, options.target)) return;
    if (options.restore) restoreReadingAnchor(element, options.restore);
  }, [options.ready, options.target, options.restore]);

  useLayoutEffect(() => {
    const element = scroller.current, surface = root.current;
    if (!options.ready || !element || !surface) return;
    const now = () => performance.now();
    const active = () => options.trackTime && document.visibilityState === 'visible' && document.hasFocus();
    const clock = readingClock(now(), active());
    let positionTimer: number | undefined;
    let observedAnchor = JSON.stringify(captureReadingAnchor(element, options.page));
    // Restoring a saved location is not a newer reading action. Ignore the
    // restoration's scroll event and leave a newer device's position intact.
    let lastPosition: string | undefined = options.restore ? observedAnchor : undefined;
    let observedAt = Date.now();
    let retryPosition = false;
    let finished = false;
    let completionSaved = false;

    function savePosition() {
      window.clearTimeout(positionTimer);
      positionTimer = undefined;
      if (!element!.isConnected) return;
      const current = latest.current;
      const anchor = captureReadingAnchor(element!, current.page);
      const key = JSON.stringify(anchor);
      if (lastPosition === key) return;
      lastPosition = key;
      retryPosition = false;
      void current.savePosition({sectionId: current.sectionId, layer: current.layer, anchor, updatedAt: observedAt})
        .catch(() => {
          if (lastPosition === key) {lastPosition = undefined; retryPosition = true;}
          current.reportError();
        });
    }

    function saveProgress() {
      const seconds = clock.take(now());
      const mark = finished && !completionSaved;
      if (!seconds && !mark) return;
      completionSaved ||= mark;
      const current = latest.current;
      void current.saveProgress({sectionId: current.sectionId, layer: current.layer, seconds, finished: mark})
        .catch(current.reportError);
    }

    function changed() {
      clock.activity(now());
      observedAt = Date.now();
      window.clearTimeout(positionTimer);
      positionTimer = window.setTimeout(savePosition, POSITION_DEBOUNCE_MS);
    }
    function scrolled() {
      const anchor = JSON.stringify(captureReadingAnchor(element!, latest.current.page));
      if (anchor === observedAnchor) return;
      observedAnchor = anchor;
      changed();
    }
    function flush() {
      savePosition();
      saveProgress();
    }
    function visibility() {
      const visible = active();
      clock.active(now(), visible);
      if (!visible) flush();
    }
    function finish() {
      if (options.trackTime) finished = true;
      flush();
    }

    function activity() {
      if (active()) clock.activity(now());
    }
    function paneActivity(event: Event) {
      if (event.target !== element) activity();
    }
    if (!options.restore) changed();
    const interval = window.setInterval(() => {
      if (positionTimer !== undefined || retryPosition) savePosition();
      saveProgress();
    }, PROGRESS_FLUSH_MS);
    session.current = {finish, changed, flush};
    element.addEventListener('scroll', scrolled, {passive: true});
    surface.addEventListener('scroll', paneActivity, {capture: true, passive: true});
    surface.addEventListener('pointerdown', activity, {passive: true});
    surface.addEventListener('pointermove', activity, {passive: true});
    window.addEventListener('keydown', activity);
    window.addEventListener('online', flush);
    window.addEventListener('focus', visibility);
    window.addEventListener('blur', visibility);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      if (positionTimer !== undefined) flush();
      else saveProgress();
      session.current = null;
      window.clearInterval(interval);
      element.removeEventListener('scroll', scrolled);
      surface.removeEventListener('scroll', paneActivity, true);
      surface.removeEventListener('pointerdown', activity);
      surface.removeEventListener('pointermove', activity);
      window.removeEventListener('keydown', activity);
      window.removeEventListener('online', flush);
      window.removeEventListener('focus', visibility);
      window.removeEventListener('blur', visibility);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [options.ready, options.sectionId, options.layer, options.trackTime]);

  return {
    root, scroller,
    finish: () => session.current?.finish(), changed: () => session.current?.changed(), flush: () => session.current?.flush(),
  };
}
