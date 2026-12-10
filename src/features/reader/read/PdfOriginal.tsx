import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import {AnnotationType, getDocument, GlobalWorkerOptions, TextLayer} from 'pdfjs-dist/legacy/build/pdf.mjs';
import type {PageViewport, PDFDocumentProxy, PDFPageProxy} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {useStudyLookupAvailable} from '../../mini/studyLookup';
import {restorePassageText} from '../ask/anchors';
import type {Passage} from '../ask/model';
import './pdfText.css';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Recreate the original selectable text even when Ask has replaced the PDF pane. */
export async function readPdfPassage(loadUrl: () => Promise<string | null>, passage: Passage, signal: AbortSignal) {
  const number = passage.anchor.page;
  if (!number) return null;
  const url = await loadUrl();
  signal.throwIfAborted();
  if (!url) return null;
  const task = getDocument({url, useSystemFonts: true, disableRange: true});
  const cancel = () => {void task.destroy().catch(() => {});};
  signal.addEventListener('abort', cancel, {once: true});
  try {
    const pdf = await task.promise;
    if (number > pdf.numPages) return null;
    const page = await pdf.getPage(number);
    const content = await page.getTextContent();
    signal.throwIfAborted();
    const root = document.createElement('div');
    const pane = root.appendChild(document.createElement('div'));
    pane.className = 'textLayer';
    pane.dataset.readerPassage = 'original';
    pane.dataset.readerPage = String(number);
    // PDF.js creates a selectable span for each nonempty text item. Preserve
    // those boundaries so saved offsets use the same spaces as a selection.
    for (const item of content.items) {
      if ('str' in item && item.str) pane.appendChild(document.createElement('span')).textContent = item.str;
    }
    return restorePassageText(root, passage) ?? null;
  } finally {
    signal.removeEventListener('abort', cancel);
    await task.destroy();
  }
}

type PageProps = {
  loadUrl: () => Promise<string | null>;
  page: number;
  onPage?: (page: number) => void;
  label?: string;
  onReady?: (frame: HTMLElement, page: number) => (() => void) | undefined;
  onPageCount?: (count: number) => void;
  exactPage?: boolean;
};

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => setWidth(Math.floor(element.clientWidth));
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  return {ref, width};
}

function addWebLinks(frame: HTMLElement, viewport: PageViewport, annotations: readonly unknown[]) {
  const targets: {link: HTMLAnchorElement; left: number; right: number; top: number; bottom: number}[] = [];
  for (const value of annotations) {
    if (!value || typeof value !== 'object') continue;
    const {annotationType, url, rect, overlaidText} = value as Record<string, unknown>;
    if (annotationType !== AnnotationType.LINK || typeof url !== 'string' || !/^https?:\/\//i.test(url) ||
        !Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) continue;
    let destination: URL;
    try {destination = new URL(url);} catch {continue;}
    if (destination.username || destination.password) continue;
    const [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]);
    const [x2, y2] = viewport.convertToViewportPoint(rect[2], rect[3]);
    const left = Math.max(0, Math.min(x1, x2)), right = Math.min(viewport.width, Math.max(x1, x2));
    const top = Math.max(0, Math.min(y1, y2)), bottom = Math.min(viewport.height, Math.max(y1, y2));
    if (!(right > left && bottom > top)) continue;
    const link = frame.ownerDocument.createElement('a');
    link.className = 'reader-pdf-web-link';
    link.href = destination.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', typeof overlaidText === 'string' && overlaidText.trim() ? overlaidText : destination.href);
    // Keyboard links remain focusable, but pointer gestures reach the text layer.
    Object.assign(link.style, {pointerEvents: 'none', left: left + 'px', top: top + 'px', width: (right - left) + 'px', height: (bottom - top) + 'px'});
    frame.append(link);
    targets.push({link, left, right, top, bottom});
  }
  if (!targets.length) return;
  function onClick(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.detail !== 1 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        (event.target instanceof Element && event.target.closest('a')) ||
        !frame.ownerDocument.getSelection()?.isCollapsed) return;
    const bounds = frame.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const x = (event.clientX - bounds.left) * viewport.width / bounds.width;
    const y = (event.clientY - bounds.top) * viewport.height / bounds.height;
    const picked = targets.find(target => x >= target.left && x <= target.right && y >= target.top && y <= target.bottom);
    if (!picked) return;
    event.preventDefault();
    event.stopPropagation();
    picked.link.click();
  }
  frame.addEventListener('click', onClick);
  return () => {
    frame.removeEventListener('click', onClick);
    for (const {link} of targets) link.remove();
  };
}

export default function PdfOriginal({loadUrl, page, onPage, label, onReady, onPageCount, exactPage}: PageProps) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{pdf: PDFDocumentProxy} | {pdf: null; error: string} | null>(null);
  useEffect(() => {
    let disposed = false;
    let task: ReturnType<typeof getDocument> | undefined;
    setResult(null);
    void (async () => {
      try {
        const url = await loadUrl();
        if (disposed) return;
        if (!url) {
          setResult({pdf: null, error: 'The original PDF file is unavailable.'});
          return;
        }
        task = getDocument({url, useSystemFonts: true, disableRange: true});
        const pdf = await task.promise;
        if (!disposed) setResult({pdf});
      } catch {
        if (!disposed) setResult({pdf: null, error: 'The original PDF could not be opened.'});
      }
    })();
    return () => {
      disposed = true;
      void task?.destroy().catch(() => {});
    };
  }, [loadUrl, attempt]);

  useEffect(() => {
    if (result?.pdf) onPageCount?.(result.pdf.numPages);
  }, [result, onPageCount]);

  if (!result) return <p className="reader-support" role="status">Opening original PDF…</p>;
  if (!result.pdf) return <div className="reader-message">
    <p role="status">{result.error}</p>
    <button type="button" className="reader-control" onClick={() => setAttempt(n => n + 1)}>Try again</button>
  </div>;
  if (exactPage && (page < 1 || page > result.pdf.numPages)) {
    return <p role="status">The original scan is unavailable for this page.</p>;
  }
  const shown = Math.min(Math.max(1, page), result.pdf.numPages);
  return <div className="reader-pdf" data-reader-pdf-pages={result.pdf.numPages} data-reader-pdf-id={result.pdf.fingerprints[0]}>
    {onPage && <div className="reader-pdf-bar" aria-label="PDF page controls">
      <button type="button" className="reader-icon" aria-label="Previous page" disabled={shown <= 1} onClick={() => onPage(shown - 1)}>
        <ChevronLeft aria-hidden="true" size={18}/>
      </button>
      <p aria-live="polite">Page {shown} of {result.pdf.numPages}</p>
      <button type="button" className="reader-icon" aria-label="Next page" disabled={shown >= result.pdf.numPages} onClick={() => onPage(shown + 1)}>
        <ChevronRight aria-hidden="true" size={18}/>
      </button>
    </div>}
    <PdfPage key={shown} pdf={result.pdf} number={shown} label={label} onReady={onReady}/>
  </div>;
}

function PdfPage({pdf, number, label, onReady}: {pdf: PDFDocumentProxy; number: number} & Pick<PageProps, 'label' | 'onReady'>) {
  const {ref, width} = useWidth();
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [painted, setPainted] = useState<{frame: HTMLElement; page: PDFPageProxy; viewport: PageViewport} | null>(null);
  const webLinks = useStudyLookupAvailable();

  useEffect(() => {
    if (painted && status === 'ready') return onReady?.(painted.frame, number);
  }, [painted, status, number, onReady]);

  useEffect(() => {
    if (!painted || !webLinks) return;
    const {frame, page, viewport} = painted;
    let removed = false;
    let removeLinks: (() => void) | undefined;
    void page.getAnnotations({intent: 'display'}).then(annotations => {
      if (!removed) removeLinks = addWebLinks(frame, viewport, annotations);
    }).catch(() => {});
    return () => { removed = true; removeLinks?.(); };
  }, [painted, webLinks]);

  useEffect(() => {
    if (!width) return;
    const mount = ref.current!;
    let removed = false;
    let paint: ReturnType<PDFPageProxy['render']> | undefined;
    let text: TextLayer | undefined;
    setStatus('loading');
    setPainted(null);

    void (async () => {
      try {
        const page = await pdf.getPage(number);
        if (removed) return;
        const full = page.getViewport({scale: 1});
        const viewport = page.getViewport({scale: Math.min(2, width / full.width)});
        const output = Math.min(devicePixelRatio || 1, 2, Math.sqrt(12_000_000 / (viewport.width * viewport.height)));
        const frame = document.createElement('div');
        frame.className = 'reader-pdf-page';
        frame.style.width = viewport.width + 'px';
        frame.style.height = viewport.height + 'px';
        frame.style.setProperty('--total-scale-factor', String(viewport.scale * viewport.userUnit));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width * output));
        canvas.height = Math.max(1, Math.floor(viewport.height * output));
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', label ?? 'Original PDF page ' + number);
        const selectable = document.createElement('div');
        selectable.className = 'textLayer';
        selectable.dataset.readerPassage = 'original';
        selectable.dataset.readerPage = String(number);
        selectable.setAttribute('role', 'region');
        selectable.setAttribute('aria-label', label ? 'Selectable text for ' + label : 'Selectable text for PDF page ' + number);
        frame.append(canvas, selectable);

        paint = page.render({
          canvas, viewport,
          transform: output === 1 ? undefined : [output, 0, 0, output, 0, 0],
        });
        text = new TextLayer({textContentSource: page.streamTextContent(), container: selectable, viewport});
        // Use physical CSS pixels for the raw box. It is rotated in CSS over
        // the canvas, including in webviews without CSS round() support.
        const quarterTurn = viewport.rotation % 180 !== 0;
        selectable.style.width = Math.floor(quarterTurn ? viewport.height : viewport.width) + 'px';
        selectable.style.height = Math.floor(quarterTurn ? viewport.width : viewport.height) + 'px';
        await Promise.all([paint.promise, text.render()]);
        if (!removed) {
          mount.replaceChildren(frame);
          setPainted({frame, page, viewport});
          setStatus('ready');
        }
      } catch {
        if (!removed) {
          mount.replaceChildren();
          setStatus('failed');
        }
      }
    })();
    return () => {
      removed = true;
      paint?.cancel();
      text?.cancel();
    };
  }, [attempt, number, pdf, ref, width, label]);

  return <>
    {status === 'loading' && <p className="reader-support" role="status">Loading page {number}…</p>}
    {status === 'failed' && <div className="reader-message">
      <p role="status">Page {number} could not be displayed.</p>
      <button type="button" className="reader-control" onClick={() => setAttempt(n => n + 1)}>Retry page</button>
    </div>}
    <div ref={ref} className="reader-pdf-mount"/>
  </>;
}
