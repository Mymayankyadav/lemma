import {useCallback, useMemo, useRef, useState} from 'react';
import {isFlagOn} from '../../../flags';
import {Sheet, SnackbarProvider} from '../../../ui/v8';
import {liveReader, type LiveReadingBook} from '../shared/liveReader';
import {indexSections} from '../shared/readingModel';
import ReaderDialog from '../read/ReaderDialog';
import {MarksPanel, useReaderMarks, V8MarksPanel} from './ReaderMarks';

/** Retired sections must not hide the book's preserved marks or its export. */
export default function BookMarksAccess({book}: {book: LiveReadingBook}) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const index = useMemo(() => indexSections(book.sections), [book.sections]);
  const loadSection = useCallback((id: string) => {
    const section = index.byId.get(id);
    if (!section) return Promise.reject(new Error('This section is no longer in the book.'));
    return liveReader.section(book, section);
  }, [book, index]);
  const loadPdf = useCallback(() => liveReader.pdfUrl(book.id, book.ownerId), [book.id, book.ownerId, book.source.version]);
  const marks = useReaderMarks({book, ownerId: book.ownerId, sourceVersion: book.source.version,
    index, root, layer: 'original', loadSection, loadPdf});
  if (isFlagOn('v8Look')) return <SnackbarProvider><div ref={root}>
    <p>{book.title}</p>
    <button type="button" className="v8-control v8-action-button" onClick={() => setOpen(true)}>Marks</button>
    <Sheet open={open} title="Marks" initialDetent="full" cancelLabel="Close" onClose={() => setOpen(false)}>
      <V8MarksPanel marks={marks} onVisit={() => setOpen(false)} onDismiss={() => setOpen(false)}/>
    </Sheet>
  </div></SnackbarProvider>;
  return <div ref={root}>
    <p>{book.title}</p>
    <button type="button" className="reader-control" onClick={() => setOpen(true)}>Marks</button>
    {open && <ReaderDialog title="Marks" onClose={() => setOpen(false)}><MarksPanel marks={marks}/></ReaderDialog>}
  </div>;
}
