import { Link } from 'react-router';
import { libraryBookHref } from './entry';

export default function LibraryPreparationLink({ book }: { book: string }) {
  return <Link className="reader-text-button" to={libraryBookHref(book)}>View Library progress</Link>;
}
