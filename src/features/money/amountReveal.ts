import { useSyncExternalStore } from 'react';
import { authGeneration, authOwner, authSignedOut, onAccountChange } from '../../data/authBoundary';
import { readDeviceSession } from '../../data/deviceSession';
import { getMode } from '../../data/mode';
import { unlockMoney } from '../../platform/money';
import { isNative } from '../../platform/native';

/**
 * N302 (Owner): showing Money amounts asks for a passkey on this device. Once confirmed, amounts stay shown on every
 * Money view until the app is left (the page is hidden) or the account changes; Hide amounts conceals them at once.
 *
 * The passkey is a local check: its public key stays in this browser and each assertion is verified here against a
 * fresh challenge, the page's origin and the authenticator's user-verification flag. It keeps amounts away from someone
 * holding an unlocked phone; it is not a server credential. In the Android app the screen lock plays the same part.
 * Only a signed-in (live) owner is offered it, and only where the device has a platform authenticator; elsewhere Show
 * amounts keeps its per-screen behaviour.
 */
const prefix = 'lemma.money.amount-passkey.v1.';
type Stored = { kind: 'passkey'; id: string; key: string; alg: -7 | -257 } | { kind: 'device' };

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (value: string) => Uint8Array.from(atob(value), code => code.charCodeAt(0));
export const b64url = (bytes: Uint8Array) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (value: string) => fromB64(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4));
// ArrayBuffer.isView, not instanceof: a credential's buffers can come from another realm (an embedded browser, a test DOM).
const bytes = (value: ArrayBuffer | ArrayBufferView) => ArrayBuffer.isView(value)
  ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : new Uint8Array(value);
const random = (size: number) => crypto.getRandomValues(new Uint8Array(size));

/** The signed-in owner. Demo data is not private, so the demo keeps the plain per-screen Show. */
function scope(): string | null {
  if (getMode() !== 'live' || authSignedOut()) return null;
  return authOwner() ?? readDeviceSession()?.ownerId ?? null;
}
function storageKey() { const owner = scope(); return owner ? prefix + owner : null; }
function read(key: string | null): Stored | null {
  if (!key) return null;
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (value?.kind === 'device') return { kind: 'device' };
    return value?.kind === 'passkey' && typeof value.id === 'string' && typeof value.key === 'string' && (value.alg === -7 || value.alg === -257)
      ? { kind: 'passkey', id: value.id, key: value.key, alg: value.alg } : null;
  } catch { return null; }
}

/* The reveal for this visit. */
const listeners = new Set<() => void>();
let revealed: { generation: number; scope: string } | null = null;
let declined = false;
let ceremonies = 0;
let watching = false;
const publish = () => { for (const listener of listeners) listener(); };
function forget() { if (revealed) { revealed = null; publish(); } }
function leave() { declined = false; forget(); }
function watch() {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  onAccountChange(leave);
  // Leaving the app hides the page. A passkey or screen-lock prompt may hide it briefly too; that is not leaving.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && ceremonies === 0) leave(); });
  window.addEventListener('pagehide', leave);
}
/** "Show on this screen only": stop offering a passkey until the app is left. */
export function declineAmountPasskeyOffer(): void { watch(); declined = true; }
export const amountPasskeyOfferDeclined = () => declined;
export function amountsRevealed(): boolean {
  return revealed !== null && revealed.generation === authGeneration() && revealed.scope === scope();
}
function subscribe(listener: () => void) {
  watch();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useAmountsRevealed(): boolean {
  return useSyncExternalStore(subscribe, amountsRevealed, () => false);
}
export function concealAmounts(): void { forget(); }
function grant(generation: number, owner: string | null) {
  if (!owner || generation !== authGeneration() || owner !== scope()) return false;
  watch();
  revealed = { generation, scope: owner };
  publish();
  return true;
}
async function ceremony<T>(run: () => Promise<T>): Promise<T> {
  ceremonies++;
  try { return await run(); } finally { ceremonies--; }
}

/* Whether this device can hold the check, learned once. */
let support: boolean | null = null;
let probing: Promise<boolean> | null = null;
export function amountPasskeySupport(): boolean | null { return getMode() === 'live' ? support : false; }
export function probeAmountPasskey(): Promise<boolean> {
  if (getMode() !== 'live') return Promise.resolve(false);
  if (support !== null) return Promise.resolve(support);
  probing ??= (async () => {
    if (isNative()) return true;
    try {
      const Credential = (globalThis as { PublicKeyCredential?: { isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean> } }).PublicKeyCredential;
      if (!Credential?.isUserVerifyingPlatformAuthenticatorAvailable || !window.isSecureContext || !navigator.credentials || !crypto?.subtle) return false;
      return await Credential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch { return false; }
  })().then(value => { support = value; return value; });
  return probing;
}
export const hasAmountPasskey = () => read(storageKey()) !== null;
export const amountCheckName = () => isNative() ? 'screen lock' : 'passkey';

/** Create the passkey (or, in the Android app, confirm the screen lock) and show amounts for this visit. */
export async function setUpAmountPasskey(): Promise<boolean> {
  const key = storageKey(), owner = scope(), generation = authGeneration();
  if (!key) return false;
  const current = () => generation === authGeneration() && key === storageKey();
  if (isNative()) {
    await ceremony(unlockMoney);
    if (!current()) return false;
    localStorage.setItem(key, JSON.stringify({ kind: 'device' }));
    return grant(generation, owner);
  }
  const challenge = random(32);
  const credential = await ceremony(() => navigator.credentials.create({ publicKey: {
    rp: { name: 'Lemma' },
    user: { id: random(16), name: 'Lemma Money', displayName: 'Lemma Money' },
    challenge,
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    attestation: 'none',
    timeout: 60_000,
  } })) as PublicKeyCredential | null;
  const response = credential?.response as AuthenticatorAttestationResponse | undefined;
  const spki = response?.getPublicKey?.(), alg = response?.getPublicKeyAlgorithm?.();
  if (!credential || !response || !spki || (alg !== -7 && alg !== -257)) throw new Error('This browser could not save a passkey.');
  const client = clientData(bytes(response.clientDataJSON));
  if (client?.type !== 'webauthn.create' || client.challenge !== b64url(challenge) || client.origin !== location.origin) throw new Error('The passkey reply did not match.');
  if (!current()) return false;
  localStorage.setItem(key, JSON.stringify({ kind: 'passkey', id: b64url(bytes(credential.rawId)), key: b64(bytes(spki)), alg }));
  return grant(generation, owner);
}

/** Ask for the saved passkey (or screen lock) and show amounts for this visit. */
export async function confirmAmountPasskey(): Promise<boolean> {
  const key = storageKey(), owner = scope(), generation = authGeneration(), saved = read(key);
  if (!key || !saved) return false;
  if (saved.kind === 'device') {
    if (!isNative()) return false;
    await ceremony(unlockMoney);
    return grant(generation, owner);
  }
  const challenge = random(32);
  const assertion = await ceremony(() => navigator.credentials.get({ publicKey: {
    challenge, allowCredentials: [{ type: 'public-key', id: fromB64url(saved.id) }], userVerification: 'required', timeout: 60_000,
  } })) as PublicKeyCredential | null;
  const response = assertion?.response as AuthenticatorAssertionResponse | undefined;
  if (!assertion || !response) return false;
  const valid = await verifyAssertion({ id: saved.id, key: fromB64(saved.key), alg: saved.alg }, {
    challenge, origin: location.origin, rpId: location.hostname,
  }, {
    rawId: bytes(assertion.rawId), clientDataJSON: bytes(response.clientDataJSON),
    authenticatorData: bytes(response.authenticatorData), signature: bytes(response.signature),
  });
  return valid && grant(generation, owner);
}

/** Forget this device's passkey for amounts (the credential itself stays in the password manager until removed there). */
export function removeAmountPasskey(): void {
  const key = storageKey();
  if (key) localStorage.removeItem(key);
}

function clientData(json: Uint8Array): { type?: string; challenge?: string; origin?: string } | null {
  try { return JSON.parse(new TextDecoder().decode(json)); } catch { return null; }
}

/** DER `SEQUENCE { INTEGER r, INTEGER s }` to the fixed-width r‖s WebCrypto expects. */
export function derSignatureToRaw(der: Uint8Array, size = 32): Uint8Array | null {
  let at = 0;
  const length = () => {
    let value = der[at++];
    if (value === undefined) return -1;
    if (value & 0x80) {
      const count = value & 0x7f;
      if (count < 1 || count > 2) return -1;
      value = 0;
      for (let index = 0; index < count; index++) value = (value << 8) | (der[at++] ?? 0);
    }
    return value;
  };
  if (der[at++] !== 0x30 || length() < 0) return null;
  const out = new Uint8Array(size * 2);
  for (let part = 0; part < 2; part++) {
    if (der[at++] !== 0x02) return null;
    const size_ = length();
    if (size_ < 1 || at + size_ > der.length) return null;
    let start = at, count = size_;
    while (count > size && der[start] === 0) { start++; count--; }
    if (count > size) return null;
    out.set(der.subarray(start, start + count), part * size + size - count);
    at += size_;
  }
  return out;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, index) => value === b[index]);
const concat = (a: Uint8Array, b: Uint8Array) => { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
const sha256 = async (data: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));

/** Pure apart from WebCrypto: a WebAuthn assertion for this credential, challenge, origin and relying party, made with
 *  the user verified. */
export async function verifyAssertion(credential: { id: string; key: Uint8Array; alg: -7 | -257 },
  expected: { challenge: Uint8Array; origin: string; rpId: string },
  assertion: { rawId: Uint8Array; clientDataJSON: Uint8Array; authenticatorData: Uint8Array; signature: Uint8Array }): Promise<boolean> {
  try {
    if (b64url(assertion.rawId) !== credential.id) return false;
    const client = clientData(assertion.clientDataJSON);
    if (client?.type !== 'webauthn.get' || client.challenge !== b64url(expected.challenge) || client.origin !== expected.origin) return false;
    const data = assertion.authenticatorData;
    if (data.length < 37) return false;
    if (!sameBytes(data.subarray(0, 32), await sha256(new TextEncoder().encode(expected.rpId)))) return false;
    // User present (0x01) and user verified (0x04).
    if ((data[32] & 0x05) !== 0x05) return false;
    const signed = concat(data, await sha256(assertion.clientDataJSON));
    const ec = credential.alg === -7;
    const key = await crypto.subtle.importKey('spki', credential.key as Uint8Array<ArrayBuffer>,
      ec ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const signature = ec ? derSignatureToRaw(assertion.signature) : assertion.signature;
    if (!signature) return false;
    return await crypto.subtle.verify(ec ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'RSASSA-PKCS1-v1_5' }, key,
      signature as Uint8Array<ArrayBuffer>, signed as Uint8Array<ArrayBuffer>);
  } catch { return false; }
}

/** Tests only: forget the visit's reveal and the probed support. */
export function resetAmountRevealForTests(): void { revealed = null; declined = false; support = null; probing = null; ceremonies = 0; publish(); }
