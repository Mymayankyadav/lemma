/** Portable encrypted export. Passwords and plaintext are never written to browser storage. */
const format = 'lemma-money-encrypted';
const iterations = 600_000;
const maxBytes = 32 * 1024 * 1024;
const encoder = new TextEncoder();
const aad = encoder.encode('lemma-money-encrypted:v1:AES-256-GCM:PBKDF2-SHA256');
function passwordBytes(password: string): Uint8Array<ArrayBuffer> {
  const bytes = encoder.encode(password);
  if (password.length < 12 || bytes.byteLength > 1024) throw new Error('Use a password or passphrase of 12 or more characters, up to 1,024 bytes.');
  return bytes;
}
function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return btoa(binary);
}
function unbase64(value: unknown, max: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('Invalid backup encoding.');
  const binary = atob(value);
  if (binary.length > max) throw new Error('Backup exceeds its size limit.');
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
async function key(password: string, salt: Uint8Array<ArrayBuffer>, usage: KeyUsage[], count = iterations): Promise<CryptoKey> {
  const bytes = passwordBytes(password);
  try {
    const source = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: count }, source, { name: 'AES-GCM', length: 256 }, false, usage);
  } finally { bytes.fill(0); }
}
export async function encryptMoneyBackup(plaintext: string, password: string): Promise<string> {
  if (!crypto.subtle) throw new Error('Encrypted export needs a secure browser connection.');
  const bytes = encoder.encode(plaintext);
  if (bytes.byteLength > maxBytes) throw new Error('The export exceeds 32 MB. Contact support for a larger account export.');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, await key(password, salt, ['encrypt']), bytes);
    return JSON.stringify({ format, version: 1, algorithm: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations, salt: base64(salt), iv: base64(iv), ciphertext: base64(new Uint8Array(ciphertext)) });
  } finally { bytes.fill(0); }
}
/** Decryption returns data for inspection only; it does not write financial records. */
export async function decryptMoneyBackup(serialized: string, password: string): Promise<string> {
  if (serialized.length > 45 * 1024 * 1024) throw new Error('Backup exceeds its size limit.');
  const value = JSON.parse(serialized) as Record<string, unknown>;
  if (!value || value.format !== format || value.version !== 1 || value.algorithm !== 'AES-256-GCM' || value.kdf !== 'PBKDF2-SHA256' || value.iterations !== iterations) throw new Error('Unsupported Money backup.');
  const salt = unbase64(value.salt, 16), iv = unbase64(value.iv, 12), ciphertext = unbase64(value.ciphertext, maxBytes + 16);
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) throw new Error('Invalid Money backup.');
  try {
    const plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, await key(password, salt, ['decrypt']), ciphertext));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(plaintext); }
    finally { plaintext.fill(0); }
  } catch { throw new Error('The password is incorrect or the backup has changed.'); }
}
