import { LemmaError } from '../../../data/api';
import { MAX_SOURCE_FILE_BYTES } from '../../../pdf/validate';
import { arxivId, boundedBody, ImportProblem } from '../../../../supabase/functions/reader-import/arxiv';
import type { AddRequest } from './AddBook';
import { uploadKind } from './model';

export function documentLink(input: string): Pick<Extract<AddRequest, {kind: 'arxiv'}>, 'kind' | 'id'> |
  Pick<Extract<AddRequest, {kind: 'url'}>, 'kind' | 'url'> | null {
  const value = input.trim();
  if (arxivId(value)) return { kind: 'arxiv', id: value };
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && url.hostname !== 'arxiv.org')
      return { kind: 'url', url: url.href };
  } catch { /* The input is neither an arXiv ID nor a URL. */ }
  return null;
}

function decodedFilename(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function attachmentFilename(header: string) {
  let plain: string | undefined;
  for (const [, key, quoted, unquoted] of header.matchAll(/;\s*([^;=\s]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;]*))/g)) {
    const value = quoted?.replace(/\\(.)/g, '$1') ?? unquoted?.trim();
    if (!value) continue;
    if (key.toLowerCase() === 'filename') plain ??= value;
    if (key.toLowerCase() === 'filename*') {
      const utf8 = /^UTF-8'[^']*'(.+)$/i.exec(value)?.[1];
      if (utf8) return decodedFilename(utf8);
    }
  }
  return plain;
}

export async function downloadLinkedDocument(url: string): Promise<File> {
  const input = documentLink(url);
  if (input?.kind !== 'url') throw new LemmaError('invalid', 'Enter a direct HTTPS document link.');
  const unavailable = () => new LemmaError('invalid', 'Could not download this link. Try a public document link or upload the file.');
  try {
    // This fetch uses the browser's cross-origin policy and carries no Lemma session or referrer.
    const response = await fetch(input.url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw unavailable();
    const resolved = new URL(response.url || input.url);
    if (resolved.protocol !== 'https:') throw unavailable();
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (type === 'text/html' || type === 'application/xhtml+xml')
      throw new LemmaError('invalid', 'This link opens a web page. Use a direct link to its document or upload the file.');
    const filename = decodedFilename(resolved.pathname.split('/').filter(Boolean).at(-1) ?? 'document');
    const attachment = !uploadKind({name: filename, type: ''}) && attachmentFilename(response.headers.get('content-disposition') ?? '');
    const bytes = await boundedBody(response, MAX_SOURCE_FILE_BYTES,
      new ImportProblem(413, 'Choose a file no larger than 50 MB.'));
    return new File([bytes], (attachment || filename).replace(/[\\/]/g, '_'), {type});
  } catch (error) {
    if (error instanceof LemmaError) throw error;
    if (error instanceof ImportProblem) throw new LemmaError('invalid', error.message);
    throw unavailable();
  }
}
