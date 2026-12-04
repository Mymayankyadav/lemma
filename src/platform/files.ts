/**
 * AW2 (v7 UX audit r3, Owner decision E14): files the Android app hands to the system. A WebView cannot save a
 * download, so a backup goes to Android's share sheet instead (Files, Drive, email), through the app's own plugin.
 * Loaded only inside the app (Export imports it dynamically after `isNative()`).
 */
import {platformPort} from './port';

// The Android WebView serializes the complete Capacitor call into one string.
// Use V8's 32-bit String::kMaxLength so the guard also works on 32-bit devices.
export const ANDROID_BRIDGE_STRING_LIMIT=2**28-16;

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
export async function shareFile(blob: Blob, name: string, title = 'Save your Lemma backup', isCurrent?: () => boolean): Promise<boolean> {
  if(blob.size>ANDROID_BRIDGE_STRING_LIMIT)throw new RangeError('The file exceeds the Android share limit');
  const text = await blob.text();
  const mime=blob.type||'application/json';
  if(!fitsAndroidShare(text,name,mime,title))throw new RangeError('The file exceeds the Android share limit');
  const native = await platformPort.native();
  if (isCurrent && !isCurrent()) return false;
  const {shared} = await native.shareFile({name, mime, text, title});
  return shared === true;
}
