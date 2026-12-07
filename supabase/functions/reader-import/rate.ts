export const HOURLY_IMPORTS = 20;
export const IMPORT_QUOTA_RESOURCE = 'reader_import_quota';
const hour = 60 * 60 * 1000;

type Receipt = { operationId: string; createdAt: string };
export interface ImportReceipts {
  usedSlots(userId: string, since: string): Promise<ReadonlySet<number>>;
  latest(userId: string, slot: number): Promise<Receipt | null>;
  insert(userId: string, slot: number, operationId: string): Promise<boolean>;
}

async function nextId(userId: string, slot: number, previous: string | null) {
  const key = new TextEncoder().encode(`${IMPORT_QUOTA_RESOURCE}/${userId}/${slot}/${previous ?? ''}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', key), 0, 16);
  hash[6] = 0x80 | hash[6] & 0x0f;
  hash[8] = 0x80 | hash[8] & 0x3f;
  const hex = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Each slot may be used once per rolling hour. All workers racing for a slot insert the same next receipt ID. */
export async function reserveImport(store: ImportReceipts, userId: string, now = Date.now()): Promise<boolean> {
  const cutoff = now - hour;
  const used = await store.usedSlots(userId, new Date(cutoff).toISOString());
  for (let slot = 0; slot < HOURLY_IMPORTS; slot++) {
    if (used.has(slot)) continue;
    const receipt = await store.latest(userId, slot);
    if (receipt && Date.parse(receipt.createdAt) > cutoff) continue;
    const id = await nextId(userId, slot, receipt?.operationId ?? null);
    if (await store.insert(userId, slot, id)) return true;
  }
  return false;
}
