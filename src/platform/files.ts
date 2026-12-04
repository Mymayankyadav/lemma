/**
 * AW2 (v7 UX audit r3, Owner decision E14): files the Android app hands to the system. A WebView cannot save a
 * download, so a backup goes to Android's share sheet instead (Files, Drive, email), through the app's own plugin.
 * Loaded only inside the app (Export imports it dynamically after `isNative()`).
 */
import {platformPort} from './port';

const SHARE_CHUNK_BYTES = 256 * 1024;

/** The backup's file name for a day, as the website's download names it. */
export function backupFileName(now: Date = new Date()): string {
  return 'lemma-backup-' + now.toISOString().slice(0, 10) + '.json';
}

/** Hand `blob` to the share sheet as `name`. Resolves true when the sheet opened; rejects when it could not. */
export async function shareFile(blob: Blob, name: string, title = 'Save your Lemma backup', isCurrent = () => true): Promise<boolean> {
  const native = await platformPort.native();
  const mime = blob.type || 'application/json';
  if (blob.size > SHARE_CHUNK_BYTES && platformPort.discover().methods.some(method => method === 'shareFileChunk')) {
    if (!isCurrent()) return false;
    const id = crypto.randomUUID();
    let shared = false;
    try {
      await native.shareFileChunk({operation: 'start', id, name, mime, bytes: blob.size});
      const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
      for (let offset = 0; offset < blob.size; offset += SHARE_CHUNK_BYTES) {
        const end = Math.min(offset + SHARE_CHUNK_BYTES, blob.size);
        const bytes = await blob.slice(offset, end).arrayBuffer();
        if (!isCurrent()) return false;
        const text = decoder.decode(bytes, {stream: end < blob.size});
        await native.shareFileChunk({operation: 'append', id, text});
      }
      if (!isCurrent()) return false;
      shared = (await native.shareFileChunk({operation: 'finish', id, title}))?.shared === true;
      return shared;
    } finally {
      if (!shared) await native.shareFileChunk({operation: 'cancel', id}).catch(() => undefined);
    }
  }
  const text = await blob.text();
  if (!isCurrent()) return false;
  const {shared} = await native.shareFile({name, mime, text, title});
  return shared === true;
}
