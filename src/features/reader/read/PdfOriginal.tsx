import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import {getDocument, GlobalWorkerOptions, TextLayer} from 'pdfjs-dist/legacy/build/pdf.mjs';
import type {PDFDocumentProxy, PDFPageProxy} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import './pdfText.css';

GlobalWorkerOptions.workerSrc = workerUrl;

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
  const [painted, setPainted] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (painted && status === 'ready') return onReady?.(painted, number);
  }, [painted, status, number, onReady]);

  useEffect(() => {
    if (!width) return;
    const mount = ref.current!;
    let removed = false;
    let page: PDFPageProxy | undefined;
    let paint: ReturnType<PDFPageProxy['render']> | undefined;
    let text: TextLayer | undefined;
    setStatus('loading');
    setPainted(null);

    void (async () => {
      try {
        page = await pdf.getPage(number);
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
          setPainted(frame);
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
