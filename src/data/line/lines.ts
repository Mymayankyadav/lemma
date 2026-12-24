import {authGeneration, authOwner, authSignedOut} from '../authBoundary';
import {readDeviceSession, subscribeDeviceSession} from '../deviceSession';
import {getDemoProfile, getMode} from '../mode';

export interface WrittenStep {
  action: string;
  title: string;
  detail: string;
  actionNo: number | null;
  undone: boolean;
}
export interface WrittenLine {
  id: string;
  text: string;
  page: string;
  at: number;
  parts: WrittenStep[];
}
const month = 30 * 86_400_000;
export function keepRecent(rows: WrittenLine[], now: number) {
  return rows.filter(row => row.at > now - month).sort((a,b) => b.at-a.at).slice(0,200);
}

interface Sealed {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}
interface DeviceStore {
  get(id:string): Promise<Sealed | undefined>;
  replace(id:string, row:Sealed | null): Promise<void>;
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const open = indexedDB.open('lemma-line-history',1);
    open.onupgradeneeded = () => open.result.createObjectStore('lists');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
}
const storage: DeviceStore = {
  async get(id) {
    const db = await database();
    try {
      return await new Promise<Sealed | undefined>((resolve,reject) => {
        const request = db.transaction('lists').objectStore('lists').get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {db.close();}
  },
  async replace(id,row) {
    const db = await database();
    try {
      await new Promise<void>((resolve,reject) => {
        const tx = db.transaction('lists','readwrite');
        const records = tx.objectStore('lists');
        if (row) records.put(row,id);
        else records.delete(id);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally {db.close();}
  },
};

function owner() {
  if (getMode() === 'demo') return 'demo:' + getDemoProfile();
  const session = readDeviceSession();
  if (!session || authSignedOut() || session.ownerId !== authOwner()) return null;
  return session.ownerId + ':' + session.sessionId;
}

/** Keep ciphertext and a non-exportable key in IndexedDB. Bind every operation to the session that started it. */
export function deviceLines(
  store: DeviceStore = storage,
  binding: () => string | null = owner,
  clock: () => number = Date.now,
  collection = '',
) {
  let pending: Promise<unknown> = Promise.resolve();
  const encode = new TextEncoder();
  const decode = new TextDecoder();
  function serial<T>(action: () => Promise<T>): Promise<T> {
    const next = pending.then(async () => {
      if (typeof navigator !== 'undefined' && navigator.locks) return await navigator.locks.request('lemma-line-history',action);
      return await action();
    });
    pending = next.catch(() => {});
    return next;
  }
  function update(change?: (rows: WrittenLine[]) => WrittenLine[]) {
    const id = binding(), generation = authGeneration();
    const current = () => id === binding() && generation === authGeneration();
    return serial(async (): Promise<WrittenLine[]> => {
      if (!id || !current()) return [];
      const keyId = collection+id;
      const saved = await store.get(keyId);
      const additionalData = encode.encode(keyId);
      const rows: WrittenLine[] = saved ? JSON.parse(decode.decode(await crypto.subtle.decrypt(
        {name:'AES-GCM',iv:saved.iv,additionalData},saved.key,saved.data))) : [];
      if (!current()) return [];
      const now = clock();
      const list = keepRecent(change ? change(rows) : rows,now);
      if (change || list.length !== rows.length) {
        if (list.length) {
          const key = saved?.key ?? await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const data = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,encode.encode(JSON.stringify(list)));
          if (current()) await store.replace(keyId,{key,iv,data});
        } else if (current()) await store.replace(keyId,null);
      }
      return current() ? list : [];
    });
  }
  return {
    read: () => update(),
    record: (entry: WrittenLine) => update(rows => [entry,...rows.filter(row => row.id !== entry.id)]),
    undone: (id: string, part: number) => update(rows => rows.map(row => row.id !== id ? row : {
      ...row, parts:row.parts.map((step,index) => index === part ? {...step,undone:true} : step),
    })),
    clear: (id: string) => serial(() => store.replace(collection+id,null)),
    update,
  };
}

export const lines = deviceLines();
export const draftStore = deviceLines(storage,owner,Date.now,'drafts:');
export const barMemoryStore = deviceLines(storage,owner,Date.now,'bar-memory:');
let previous = owner();
if (typeof window !== 'undefined') subscribeDeviceSession(() => {
  const id = owner(), before = previous;
  previous = id;
  if (before && before !== id) void barMemoryStore.clear(before).catch(() => {});
  if (before && before !== id) void Promise.all([lines.clear(before),draftStore.clear(before)]).catch(() => {});
});
