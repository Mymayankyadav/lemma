import type { SupabaseClient } from '@supabase/supabase-js';
import { readerOriginal, sourcePdf, type ReaderOriginalExtension } from './original.ts';

export type { ReaderOriginalExtension } from './original.ts';

export interface SourceText {
  pageCount: number;
  outline: { title: string; page: number; level: number }[];
  hasText: boolean;
  pages: { page: number; label: string; body: string }[];
}

export interface OriginalUpload {
  file: Blob;
  filename: string;
  title: string;
  extension: ReaderOriginalExtension;
}

export class SourceUploadConflict extends Error {}

export async function sourceHash(file: Blob) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

function checked<T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (error || data == null) throw new Error(error?.message ?? 'Source could not be saved.');
  return data;
}

async function indexSourcePages(db: SupabaseClient, owner: string, sourceId: string, read: SourceText) {
  for (let offset = 0; offset < read.pages.length; offset += 50) {
    const pages = read.pages.slice(offset, offset + 50).map(page => {
      // The original file and Reader structure retain the full text. The legacy page index has a 20,000-character ceiling.
      const limit = (page.body.codePointAt(19_999) ?? 0) > 0xffff ? 19_999 : 20_000;
      const body = page.body.slice(0, limit).replaceAll('\0', '');
      return { ...page, body, source_id: sourceId, user_id: owner };
    });
    const result = await db.from('source_pages').upsert(pages, { onConflict: 'source_id,page', ignoreDuplicates: true });
    if (result.error) throw new Error(result.error.message);
  }
}

export async function saveSourceText(db: SupabaseClient, owner: string, sourceId: string, read: SourceText,
  confirmed?: { pageCount: number | null; status: string; hasText: boolean; originalPageCount?: number; preserveIndex?: boolean }) {
  if (confirmed?.preserveIndex && confirmed.status === 'ready') return true;
  if (!confirmed?.preserveIndex) await indexSourcePages(db, owner, sourceId, read);
  // A concurrent first open or transcription may already have saved newer metadata.
  // Physical PDF counts belong to PDF Sources. A legacy logical index remains
  // independently editable; only its extraction status may need completion.
  let query = db.from('sources').update({
    ...(confirmed?.preserveIndex ? {} : { page_count: confirmed?.originalPageCount ?? Math.max(read.pageCount, confirmed?.pageCount ?? 0),
      outline: read.outline, has_text: read.hasText || confirmed?.hasText === true }),
    ...(confirmed?.status === 'extracting' ? { status: 'ready' } : {}) }).eq('user_id', owner).eq('id', sourceId);
  query = confirmed?.pageCount != null ? query.eq('page_count', confirmed.pageCount) : query.is('page_count', null);
  if (confirmed) query = query.eq('status', confirmed.status).eq('has_text', confirmed.hasText);
  const result = await query.select('id').maybeSingle();
  if (result.error) throw new Error(result.error.message);
  return Boolean(result.data);
}

interface Reservation {
  id: string;
  status: string;
  version: number;
  filename: string;
  kind: string;
  bytes: number;
  page_count: number | null;
  storage_path: string | null;
}
const reservationFields = 'id,status,version,filename,kind,bytes,page_count,storage_path';

/** Native retries share an owner-scoped reservation and only advance its lifecycle. */
export async function storeOriginal(
  db: SupabaseClient, owner: string, pathId: string, upload: OriginalUpload, extracted?: SourceText,
) {
  const stored = sourcePdf(upload.file, upload.extension);
  const sha = await sourceHash(upload.file);
  const matching = () => db.from('sources').select(reservationFields).eq('user_id', owner)
    .eq('project_id', pathId).eq('sha256', sha);
  let row = checked(await matching().limit(1))[0] as Reservation | undefined;
  if (!row) {
    const id = crypto.randomUUID();
    const inserted = await db.from('sources').insert({ id, user_id: owner, project_id: pathId,
      title: Array.from(upload.title.trim()).slice(0, 120).join('') || 'Untitled source', filename: upload.filename, kind: 'book',
      bytes: stored.size, sha256: sha, status: 'uploading', has_text: false,
    }).select(reservationFields).single();
    if (inserted.error?.code === '23505') row = checked(await matching().limit(1))[0] as Reservation | undefined;
    else if (inserted.error || !inserted.data) {
      // A committed reservation can outlive its lost reply.
      row = (await matching().eq('id', id).maybeSingle()).data as Reservation | undefined;
    } else row = inserted.data as Reservation;
    if (!row) checked(inserted);
  }
  if (!row) throw new Error('Source could not be saved.');
  const sourceId = row.id, path = `${owner}/${sourceId}.pdf`;
  const bucket = db.storage.from('sources');
  const current = () => matching().eq('id', sourceId).maybeSingle();
  const verifyOriginal = async (candidate: Reservation) => {
    const conflict = () => new SourceUploadConflict('This source already has a different original file. Choose another Path to keep both originals.');
    if (candidate.storage_path !== path) throw conflict();
    const saved = checked(await bucket.download(path));
    let original: Blob;
    try { original = await readerOriginal(saved, candidate.filename); }
    catch { throw conflict(); }
    if ((upload.extension !== 'pdf' && original === saved) || original.size !== upload.file.size || await sourceHash(original) !== sha)
      throw conflict();
  };
  const uploadOriginal = async (candidate: Reservation) => {
    const result = await bucket.upload(path, stored, { upsert: false, contentType: 'application/pdf' });
    // A lost upload reply or a sibling can leave an object behind. Size alone
    // cannot prove its contents, including for legacy Sources with an old hash.
    if (result.error) {
      try { await verifyOriginal({ ...candidate, storage_path: path }); }
      catch (error) {
        if (error instanceof SourceUploadConflict) throw error;
        throw new Error(result.error.message);
      }
    }
  };
  if (row.status === 'ready') {
    if (row.storage_path) { await verifyOriginal(row); return sourceId; }
    // Legacy Sources stores TeX as indexed text only. Reuse its identity and
    // transcription, while attaching the identical original required by import.
    if (upload.extension !== 'tex' || !/\.(tex|latex|ltx)$/i.test(row.filename) || row.bytes !== upload.file.size)
      throw new SourceUploadConflict('This file already exists without a compatible original upload. Check it under Sources on its Path.');
    await uploadOriginal(row);
    const attached = await db.from('sources').update({ storage_path: path, bytes: stored.size })
      .eq('user_id', owner).eq('id', sourceId).eq('sha256', sha).eq('status', 'ready')
      .eq('version', row.version).is('storage_path', null).select('id').maybeSingle();
    if (attached.error) throw new Error(attached.error.message);
    const latest = checked(await current()) as Reservation;
    if (latest.status === 'ready' && latest.storage_path === path && latest.bytes === stored.size) {
      await verifyOriginal(latest);
      return sourceId;
    }
    throw new SourceUploadConflict('This source changed while its original was being attached. Try adding the same file again.');
  }
  // Do not take over the ordinary PDF uploader or a differently wrapped native file.
  if (!['uploading', 'extracting'].includes(row.status) || row.kind !== 'book' ||
      row.filename !== upload.filename || row.bytes !== stored.size ||
      (row.storage_path !== null && row.storage_path !== path) ||
      (row.status === 'extracting' && row.storage_path !== path) ||
      (upload.extension === 'pdf' && row.page_count !== null))
    throw new SourceUploadConflict('This file has an unfinished upload. Check it under Sources on its Path.');

  try {
    await uploadOriginal(row);
    if (row.status === 'uploading') {
      const started = await db.from('sources').update({ storage_path: path, status: 'extracting' })
        .eq('user_id', owner).eq('id', sourceId).eq('sha256', sha)
        .eq('status', 'uploading').eq('version', row.version).select('id').maybeSingle();
      if (started.error) throw new Error(started.error.message);
    }
    row = checked(await current()) as Reservation;
    if (row.status === 'ready') { await verifyOriginal(row); return sourceId; }
    if (row.status !== 'extracting' || row.storage_path !== path)
      throw new SourceUploadConflict('This upload changed. Try adding the same file again.');
    if (extracted) await indexSourcePages(db, owner, sourceId, extracted);
    // Publish metadata and readiness together. A sibling cannot overwrite a ready
    // source or newer metadata after finishing its own page writes.
    const metadata = extracted ? { page_count: extracted.pageCount, outline: extracted.outline, has_text: extracted.hasText } : {};
    checked(await db.from('sources').update({ ...metadata, status: 'ready' }).eq('user_id', owner).eq('id', sourceId)
      .eq('sha256', sha).eq('status', 'extracting').eq('version', row.version).select('id').maybeSingle());
    return sourceId;
  } catch (error) {
    if (!(error instanceof SourceUploadConflict)) {
      try {
        const latest = (await current()).data as Reservation | null;
        if (latest?.status === 'ready') { await verifyOriginal(latest); return sourceId; }
      } catch (recoveryError) {
        if (recoveryError instanceof SourceUploadConflict) throw recoveryError;
        // Keep the original transient failure.
      }
    }
    // Keep the reservation resumable. Aborting it could delete another identical
    // request's in-flight object or pages, which do not advance the source version.
    throw error;
  }
}
