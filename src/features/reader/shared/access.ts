import type {ReaderBook, ReadingPosition, ReadingProgress} from './readingModel';

export function updateBookProgress(book: ReaderBook | null | undefined, row: ReadingProgress) {
  if (!book) return book;
  return {...book, progress: [...book.progress.filter(item => item.sectionId !== row.sectionId || item.layer !== row.layer), row]};
}

export function lastReadingPosition(book: ReaderBook | null | undefined, position: ReadingPosition) {
  return !book || (book.position?.updatedAt ?? 0) > position.updatedAt ? book : {...book, position};
}
