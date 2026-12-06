import { isFlagOn } from '../../../flags';

export const readerEnabled = () => isFlagOn('reader');
export const libraryBookHref = (id: string) => '/read?' + new URLSearchParams({ book: id });
