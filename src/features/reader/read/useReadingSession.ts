import {useCallback, useLayoutEffect, useRef} from 'react';
import {
  captureReadingAnchor, capturePdfReadingAnchor, nextReadingObservationTime, POSITION_DEBOUNCE_MS, PROGRESS_FLUSH_MS, readingClock,
  restoreReadingAnchor, scrollToReadingTarget,
} from '../shared/readingPosition';
import type {ReadingAnchor, ReadingLayer, ReadingPosition, ProgressChange} from '../shared/readingModel';
import {isReflectedScroll} from './useReaderPaneSync';

type Options = {
  sectionId: string;
  layer: ReadingLayer;
  restore: ReadingAnchor | null;
  target?: string;
  page?: number;
  knownPositionTime?: number;
  ready: boolean;
  trackTime: boolean;
  timeLayer?: ReadingLayer;
  timePaused?: boolean;
  previewingPassage?: boolean;
  savePosition: (position: ReadingPosition) => Promise<void>;
  saveProgress: (change: ProgressChange) => Promise<void>;
  reportError: () => void;
};

export function useReadingSession(options: Options) {
  const scroller = useRef<HTMLDivElement>(null);
  const original = useRef<HTMLElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(options);
  latest.current = options;
  const session = useRef<{
    finish: () => void;
    changed: (anchor?: ReadingAnchor) => void;
    flush: () => void;
    syncTime: () => boolean;
    trackPdf: (frame: HTMLElement, page: number) => () => void;
    trackText: (pane: HTMLElement | null) => void;
  } | null>(null);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!options.ready || !element) return;
    if (options.target && scrollToReadingTarget(element, options.target)) return;
    const pane = options.restore?.originalText ? original.current ?? (options.layer === 'original' ? element : null) : element;
    if (options.restore && pane) restoreReadingAnchor(pane, options.restore);
  }, [options.ready, options.target, options.restore, options.layer]);

  useLayoutEffect(() => {
    const element = scroller.current, surface = root.current;
    if (!options.ready || !element || !surface) return;
    const now = () => performance.now();
    const active = () => options.trackTime && !latest.current.timePaused && document.visibilityState === 'visible' && document.hasFocus();
    const defaultTimeLayer = options.timeLayer ?? options.layer;
    let timePane: HTMLElement | null = options.restore?.originalText && original.current ? original.current : element;
    let timeLayer = timePane === original.current ? 'original' as const : defaultTimeLayer;
    const clocks = new Map<ReadingLayer, ReturnType<typeof readingClock>>([[timeLayer, readingClock(now(), active())]]);
    const clockFor = (layer: ReadingLayer) => {
      let clock = clocks.get(layer);
      if (!clock) {clock = readingClock(now(), false); clocks.set(layer, clock);}
      return clock;
    };
    function readingIn(layer: ReadingLayer, pane: HTMLElement | null = timePane) {
      timePane = pane;
      if (layer !== timeLayer) {
        clockFor(timeLayer).active(now(), false);
        timeLayer = layer;
        clockFor(timeLayer).active(now(), active());
      }
      if (active()) clockFor(timeLayer).activity(now());
    }
    function releaseTimePane(pane: HTMLElement) {
      if (timePane === pane) readingIn(defaultTimeLayer, element);
    }
    let positionTimer: number | undefined;
    const primaryAnchor = captureReadingAnchor(element, options.page);
    const observed = new Map<HTMLElement, string>([[element, JSON.stringify(primaryAnchor)]]);
    const pdfFrames = new Map<HTMLElement, HTMLElement>();
    const pdfPositions = new Map<number, ReadingAnchor>();
    let positionAnchor = options.restore?.pdfOffset !== undefined || options.restore?.originalText ? options.restore : primaryAnchor;
    let activePane: HTMLElement | null = positionAnchor.originalText ? original.current : positionAnchor.pdfOffset === undefined ? element : null;
    let textPosition = options.restore?.originalText ? options.restore : undefined;
    let textPane: HTMLElement | null = null;
    if (positionAnchor.pdfOffset !== undefined && positionAnchor.page) pdfPositions.set(positionAnchor.page, positionAnchor);
    // Restoring a saved location is not a newer reading action. Ignore the
    // restoration's scroll event and leave a newer device's position intact.
    let lastPosition: string | undefined = options.restore ? JSON.stringify(positionAnchor) : undefined;
    let observedAt = Math.max(Date.now(), options.knownPositionTime ?? 0);
    let retryPosition = false;
    let finished = false;
    let completionSaved = false;

    function savePosition() {
      window.clearTimeout(positionTimer);
      positionTimer = undefined;
      if (!element!.isConnected) return;
      const current = latest.current;
      // Keep the observation made by the active pane. A PDF dialog may have
      // closed or its canvas may have resized before this debounce is flushed.
      const anchor = positionAnchor;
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
      const current = latest.current;
      for (const [layer, clock] of clocks) {
        const seconds = clock.take(now());
        const mark = finished && !completionSaved && layer === options.layer;
        if (!seconds && !mark) continue;
        completionSaved ||= mark;
        void current.saveProgress({sectionId: current.sectionId, layer, seconds, finished: mark})
          .catch(current.reportError);
      }
    }

    function observe(anchor: ReadingAnchor, pane: HTMLElement | null) {
      positionAnchor = anchor;
      activePane = pane;
      if (anchor.pdfOffset !== undefined && anchor.page) pdfPositions.set(anchor.page, anchor);
      if (anchor.originalText) textPosition = anchor;
      // Page turns can precede the next canvas. Keep the actual clock owner
      // until that pane is removed or the reader interacts with another pane.
      if (pane) readingIn(anchor.originalText || anchor.pdfOffset !== undefined ? 'original' : defaultTimeLayer, pane);
      else readingIn(timeLayer);
      observedAt = nextReadingObservationTime(observedAt, latest.current.knownPositionTime ?? 0);
      window.clearTimeout(positionTimer);
      positionTimer = window.setTimeout(savePosition, POSITION_DEBOUNCE_MS);
    }
    function changed(anchor?: ReadingAnchor) {
      observe(anchor ?? captureReadingAnchor(element!, latest.current.page), anchor?.pdfOffset !== undefined ? null : element);
    }
    function scrolled(event: Event) {
      if (latest.current.previewingPassage) return;
      // Mounting/replacing an inline canvas can clamp scrollTop before its
      // final geometry is ready. That layout movement is not a reading action.
      if (element!.hasAttribute('data-reader-pdf-scroll') && !pdfFrames.has(element!)) return;
      const anchor = captureReadingAnchor(element!, latest.current.page);
      const key = JSON.stringify(anchor);
      if (key === observed.get(element!)) return;
      observed.set(element!, key);
      // A synchronized move updates the dedup baseline, not the user's saved
      // position or clock. A later real return to the old point must still save.
      if (!isReflectedScroll(event)) observe(anchor, element);
    }
    function trackText(pane: HTMLElement | null) {
      if (pane === textPane) return;
      if (textPane) {observed.delete(textPane); releaseTimePane(textPane);}
      textPane = pane;
      if (!pane) return;
      if (textPosition) restoreReadingAnchor(pane, textPosition);
      const anchor = {...captureReadingAnchor(pane, latest.current.page), originalText: true};
      observed.set(pane, JSON.stringify(anchor));
      if (positionAnchor.originalText) {
        positionAnchor = anchor;
        activePane = pane;
        if (positionTimer === undefined && !retryPosition) lastPosition = JSON.stringify(anchor);
      }
    }
    function trackPdf(frame: HTMLElement, page: number) {
      const pane = frame.closest<HTMLElement>('[data-reader-scroll]');
      if (!pane) return () => {};
      frame.dataset.readerPdfPage = String(page);
      pdfFrames.set(pane, frame);
      const restore = pdfPositions.get(page);
      if (restore) restoreReadingAnchor(pane, restore);
      const anchor = capturePdfReadingAnchor(pane, frame, page);
      pdfPositions.set(page, anchor);
      observed.set(pane, JSON.stringify(anchor));
      if (activePane === pane || (activePane === null && positionAnchor.page === page)) {
        positionAnchor = anchor;
        activePane = pane;
        if (positionTimer === undefined && !retryPosition) lastPosition = JSON.stringify(anchor);
      }
      return () => {
        if (pdfFrames.get(pane) === frame) {
          pdfFrames.delete(pane);
          if (!pane.isConnected) releaseTimePane(pane);
        }
        delete frame.dataset.readerPdfPage;
      };
    }
    function flush() {
      savePosition();
      saveProgress();
    }
    function syncTime() {
      if (timePane && !timePane.isConnected) releaseTimePane(timePane);
      const visible = active();
      clockFor(timeLayer).active(now(), visible);
      return visible;
    }
    function visibility() { if (!syncTime()) flush(); }
    function finish() {
      if (options.trackTime && defaultTimeLayer === options.layer) {
        finished = true;
        clockFor(options.layer);
      }
      flush();
    }

    function activity(event: Event) {
      if (!active()) return;
      const pane = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-reader-scroll]') : null;
      if (isReflectedScroll(event)) return;
      if (pane && (pane === textPane || pdfFrames.has(pane))) readingIn('original', pane);
      else if (pane === element) readingIn(defaultTimeLayer, element);
      else readingIn(timeLayer);
    }
    function paneActivity(event: Event) {
      if (event.target === element || latest.current.previewingPassage) return;
      const pane = event.target as HTMLElement;
      if (!(pane instanceof HTMLElement)) return;
      activity(event);
      const frame = pdfFrames.get(pane);
      if (!frame && pane !== textPane) return;
      const anchor = frame ? capturePdfReadingAnchor(pane, frame, Number(frame.dataset.readerPdfPage))
        : {...captureReadingAnchor(pane, latest.current.page), originalText: true};
      const key = JSON.stringify(anchor);
      if (key === observed.get(pane)) return;
      observed.set(pane, key);
      if (!isReflectedScroll(event)) observe(anchor, pane);
    }
    if (!options.restore) changed();
    const interval = window.setInterval(() => {
      if (positionTimer !== undefined || retryPosition) savePosition();
      saveProgress();
    }, PROGRESS_FLUSH_MS);
    session.current = {finish, changed, flush, trackPdf, trackText, syncTime};
    trackText(original.current);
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
  }, [options.ready, options.sectionId, options.layer, options.trackTime, options.timeLayer]);

  // Pane removal must release its clock even while no PDF frame is registered.
  useLayoutEffect(() => { session.current?.syncTime(); });
  useLayoutEffect(() => { session.current?.trackText(original.current); });

  // A PDF can paint before its section is ready. Changing this callback when
  // the session starts makes the painted frame register with that session too.
  const trackPdf = useCallback((frame: HTMLElement, page: number) => session.current?.trackPdf(frame, page),
    [options.ready, options.sectionId, options.layer, options.trackTime, options.timeLayer]);

  return {
    root, scroller, original, trackPdf,
    finish: () => session.current?.finish(), changed: (anchor?: ReadingAnchor) => session.current?.changed(anchor), flush: () => session.current?.flush(),
  };
}
