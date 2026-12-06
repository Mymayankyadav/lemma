import {useQuery, useQueryClient} from '@tanstack/react-query';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type {ReaderMark} from '../../../data/reader';
import type {ReaderBook, SectionIndex} from '../shared/readingModel';
import {marksOwner} from './markStore';
import {resolvePdfMark, type PdfMarkEvidence} from './markResolution';
import {collectPdfMarkEvidence, pdfMarkEvidenceKey, pdfMarkPages} from './pdfMarkEvidence';

export function usePdfMarkEvidence({owner, book, index, marks, documentKey, evidence, loadPdf}: {
  owner: string | null; book: ReaderBook; index: SectionIndex; marks: ReaderMark[]; documentKey: string;
  evidence?: PdfMarkEvidence; loadPdf?: () => Promise<string | null>;
}) {
  const queryClient = useQueryClient();
  const native = marks.filter(mark => mark.layer === 'original' && mark.anchor.page && mark.anchor.exact && index.byId.has(mark.section_id));
  const coverage = JSON.stringify(native.map(mark => {
    const section = index.byId.get(mark.section_id)!;
    return [mark.section_id, mark.anchor.page, section.pageFrom, section.pageTo];
  }).sort());
  return useQuery({
    queryKey: ['reader-pdf-mark-scan', documentKey, coverage, evidence?.documentId ?? ''],
    enabled: !!(book.pdf && owner && loadPdf && native.some(mark => !resolvePdfMark(mark, evidence, index.byId.get(mark.section_id)))),
    retry: false, staleTime: 0, refetchOnWindowFocus: false,
    queryFn: async ({signal}) => {
      const verify = () => {
        signal.throwIfAborted();
        if (!owner || marksOwner() !== owner) throw new Error('The signed-in account changed.');
      };
      verify();
      const key = pdfMarkEvidenceKey(documentKey);
      const started = queryClient.getQueryData<PdfMarkEvidence>(key);
      const url = await loadPdf!();
      verify();
      if (!url) throw new Error('The original PDF is unavailable.');
      const {getDocument, GlobalWorkerOptions} = await import('pdfjs-dist/legacy/build/pdf.mjs');
      verify();
      GlobalWorkerOptions.workerSrc = workerUrl;
      const task = getDocument({url, useSystemFonts: true, disableRange: true});
      const cancel = () => {void task.destroy().catch(() => {});};
      signal.addEventListener('abort', cancel, {once: true});
      try {
        const pdf = await task.promise;
        verify();
        const before = queryClient.getQueryData<PdfMarkEvidence>(key);
        const result = await collectPdfMarkEvidence(pdf, pdfMarkPages(native, index, pdf.numPages), signal, before);
        verify();
        const latest = queryClient.getQueryData<PdfMarkEvidence>(key);
        // A newly mounted source can replace its fingerprint while this scan runs.
        if (latest && latest !== started && latest.documentId !== result.documentId) return latest;
        const merged = latest && result.documentId && latest.documentId === result.documentId
          ? {...result, pages: new Map([...latest.pages, ...result.pages])} : result;
        queryClient.setQueryData(key, merged);
        return merged;
      } finally {
        signal.removeEventListener('abort', cancel);
        await task.destroy().catch(() => {});
      }
    },
  });
}
