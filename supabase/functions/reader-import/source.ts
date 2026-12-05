import type { SupabaseClient } from '@supabase/supabase-js';

export const readerOriginalFormats = {
  pdf: 'application/pdf', epub: 'application/epub+zip', zip: 'application/zip',
  'tar.gz': 'application/gzip', 'tex.gz': 'application/gzip', tex: 'text/x-tex',
} as const;
export type ReaderOriginalExtension = keyof typeof readerOriginalFormats;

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

function checked<T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (error || data == null) throw new Error(error?.message ?? 'Source could not be saved.');
  return data;
}

export async function saveSourceText(db: SupabaseClient, owner: string, sourceId: string, read: SourceText) {
  for (let offset = 0; offset < read.pages.length; offset += 50) {
    const pages = read.pages.slice(offset, offset + 50).map(page => ({ ...page, source_id: sourceId, user_id: owner }));
    const result = await db.from('source_pages').upsert(pages, { onConflict: 'source_id,page', ignoreDuplicates: true });
    if (result.error) throw new Error(result.error.message);
  }
  return checked(await db.from('sources').update({ page_count: read.pageCount, outline: read.outline, has_text: read.hasText })
    .eq('user_id', owner).eq('id', sourceId).select('id').single());
}

/** Use the same owner-scoped Sources rows, private bucket, hash, and guarded abort as PDF uploads. */
export async function storeOriginal(
  db: SupabaseClient, owner: string, pathId: string, upload: OriginalUpload, extracted?: SourceText,
) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await upload.file.arrayBuffer()));
  const sha = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  const existing = checked(await db.from('sources').select('id,status').eq('user_id', owner)
    .eq('project_id', pathId).eq('sha256', sha).limit(1));
  if (existing[0]) {
    if (existing[0].status === 'ready') return existing[0].id as string;
    throw new SourceUploadConflict('This file is already being uploaded. Open it from the Library once it is ready.');
  }

  const title = upload.title.trim().slice(0, 120) || 'Untitled source';
  const sourceId = crypto.randomUUID();
  const path = `${owner}/${sourceId}.${upload.extension}`;
  const bucket = db.storage.from('sources');
  // Upload against an existing rows-based reservation so the ordinary source lifecycle can recover it.
  const inserted = await db.from('sources').insert({ id: sourceId, user_id: owner, project_id: pathId,
    title, filename: upload.filename, kind: 'book',
    bytes: upload.file.size, sha256: sha, status: 'uploading', has_text: false,
  }).select('id').single();
  if (inserted.error?.code === '23505') {
    const duplicate = checked(await db.from('sources').select('id,status').eq('user_id', owner)
      .eq('project_id', pathId).eq('sha256', sha).limit(1));
    if (duplicate[0]?.status === 'ready') return duplicate[0].id as string;
    throw new SourceUploadConflict('This file is already being uploaded. Try again shortly.');
  }
  checked(inserted);
  try {
    const result = await bucket.upload(path, upload.file, { upsert: false, contentType: readerOriginalFormats[upload.extension] });
    if (result.error) throw new Error(result.error.message);
    checked(await db.from('sources').update({ storage_path: path, status: 'extracting' })
      .eq('user_id', owner).eq('id', sourceId).select('id').single());
    if (extracted) await saveSourceText(db, owner, sourceId, extracted);
    checked(await db.from('sources').update({ status: 'ready' }).eq('user_id', owner).eq('id', sourceId).select('id').single());
    return sourceId;
  } catch (error) {
    const row = await db.from('sources').select('status,version').eq('user_id', owner).eq('id', sourceId).maybeSingle();
    if (row.data?.status === 'ready') return sourceId; // The completion reply may have been lost.
    if (row.data) {
      const aborted = await db.rpc('abort_source_import', { p_id: sourceId, p_sha: sha, p_version: row.data.version });
      if (!aborted.error && aborted.data === true) await bucket.remove([path]).catch(() => undefined);
    }
    throw error;
  }
}
