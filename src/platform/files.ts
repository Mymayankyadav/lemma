/**
 * AW2 (v7 UX audit r3, Owner decision E14): files the Android app hands to the system. A WebView cannot save a
 * download, so a backup goes to Android's share sheet instead (Files, Drive, email), through the app's own plugin.
 * Loaded only inside the app (Export imports it dynamically after `isNative()`).
 */
import {platformPort} from './port';

const SHARE_CHUNK_BYTES = 256 * 1024;

// Older Android bridges serialize the complete Capacitor call into one string.
// Use V8's 32-bit limit to guard that fallback on all Android devices.
export const ANDROID_BRIDGE_STRING_LIMIT=2**28-16;

export function supportsChunkedFileShare():boolean {
  const capabilities = platformPort.discover();
  return capabilities.kind === 'legacy-android' && capabilities.methods.includes('shareFileChunk');
}

function fitsAndroidShare(text:string,name:string,mime:string,title:string) {
  const envelope=JSON.stringify({callbackId:String(Number.MAX_SAFE_INTEGER),pluginId:'LemmaNative',methodName:'shareFile',
    options:{name,mime,text:'',title}});
  let length=text.length+envelope.length;
  // Capacitor's JSON escaping adds a backslash or a six-character Unicode escape.
  for(const [character] of text.matchAll(/["\\\u0000-\u001f]/g)){
    length+=/[\u0000-\u0007\u000b\u000e-\u001f]/.test(character)?5:1;
    if(length>ANDROID_BRIDGE_STRING_LIMIT)return false;
  }
  return length<=ANDROID_BRIDGE_STRING_LIMIT;
}

/** The backup's file name for a day, as the website's download names it. */
export function backupFileName(now: Date = new Date()): string {
  return 'lemma-backup-' + now.toISOString().slice(0, 10) + '.json';
}

/** Hand `blob` to the share sheet as `name`. Resolves true when the sheet opened; rejects when it could not. */
export async function shareFile(blob: Blob, name: string, title = 'Save your Lemma backup', isCurrent = () => true): Promise<boolean> {
  const native = await platformPort.native();
  const mime = blob.type || 'application/json';
  if (blob.size > SHARE_CHUNK_BYTES && supportsChunkedFileShare()) {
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
  if(blob.size>ANDROID_BRIDGE_STRING_LIMIT)throw new RangeError('The file exceeds the Android share limit');
  const text = await blob.text();
  if (!isCurrent()) return false;
  if(!fitsAndroidShare(text,name,mime,title))throw new RangeError('The file exceeds the Android share limit');
  const {shared} = await native.shareFile({name, mime, text, title});
  return shared === true;
}
