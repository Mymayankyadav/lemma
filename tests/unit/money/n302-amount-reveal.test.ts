import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import {
  amountsRevealed, b64url, concealAmounts, confirmAmountPasskey, derSignatureToRaw, hasAmountPasskey, probeAmountPasskey,
  removeAmountPasskey, resetAmountRevealForTests, verifyAssertion,
} from '../../../src/features/money/amountReveal';
import { layoutDates, thinnedDates } from '../../../src/features/money/FanChart';

beforeAll(() => { vi.stubGlobal('crypto', webcrypto); });

const subtle = webcrypto.subtle;
const sha256 = async (data: Uint8Array) => new Uint8Array(await subtle.digest('SHA-256', data));
/** The DER form an authenticator returns, from WebCrypto's fixed-width r‖s. */
function rawToDer(raw: Uint8Array): Uint8Array {
  const integer = (part: Uint8Array) => {
    let start = 0;
    while (start < part.length - 1 && part[start] === 0) start++;
    const body = part.subarray(start);
    return body[0] & 0x80 ? [0x02, body.length + 1, 0, ...body] : [0x02, body.length, ...body];
  };
  const r = integer(raw.subarray(0, 32)), s = integer(raw.subarray(32));
  return new Uint8Array([0x30, r.length + s.length, ...r, ...s]);
}
async function authenticator(rpId: string, flags = 0x05) {
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const spki = new Uint8Array(await subtle.exportKey('spki', pair.publicKey));
  const rawId = webcrypto.getRandomValues(new Uint8Array(16));
  async function sign(challenge: Uint8Array, origin: string, options: { flags?: number; type?: string } = {}) {
    const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: options.type ?? 'webauthn.get', challenge: b64url(challenge), origin }));
    const authenticatorData = new Uint8Array([...await sha256(new TextEncoder().encode(rpId)), options.flags ?? flags, 0, 0, 0, 1]);
    const signed = new Uint8Array([...authenticatorData, ...await sha256(clientDataJSON)]);
    const raw = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed));
    return { rawId, clientDataJSON, authenticatorData, signature: rawToDer(raw) };
  }
  return { spki, rawId, sign };
}

describe('N302 · passkey check for Money amounts', () => {
  afterEach(() => { resetAmountRevealForTests(); vi.unstubAllGlobals(); vi.stubGlobal('crypto', webcrypto); });

  it('reads an authenticator’s DER signature as fixed-width r‖s, padding short integers and dropping sign bytes', () => {
    const raw = new Uint8Array(64);
    raw.set([0x80, 1, 2], 0);           // a high r needs a leading zero in DER
    raw.set([0, 0, 7], 32);             // a short s loses its leading zeros in DER
    raw[63] = 9;
    expect(derSignatureToRaw(rawToDer(raw))).toEqual(raw);
    expect(derSignatureToRaw(new Uint8Array([0x31, 0]))).toBeNull();
  });

  it('accepts only a user-verified assertion for this credential, challenge, origin and relying party', async () => {
    const device = await authenticator('lemma.example');
    const credential = { id: b64url(device.rawId), key: device.spki, alg: -7 as const };
    const challenge = webcrypto.getRandomValues(new Uint8Array(32));
    const expected = { challenge, origin: 'https://lemma.example', rpId: 'lemma.example' };
    expect(await verifyAssertion(credential, expected, await device.sign(challenge, expected.origin))).toBe(true);
    expect(await verifyAssertion(credential, { ...expected, challenge: new Uint8Array(32) }, await device.sign(challenge, expected.origin))).toBe(false);
    expect(await verifyAssertion(credential, expected, await device.sign(challenge, 'https://evil.example'))).toBe(false);
    expect(await verifyAssertion(credential, expected, await device.sign(challenge, expected.origin, { flags: 0x01 }))).toBe(false);
    expect(await verifyAssertion(credential, expected, await device.sign(challenge, expected.origin, { type: 'webauthn.create' }))).toBe(false);
    expect(await verifyAssertion(credential, { ...expected, rpId: 'other.example' }, await device.sign(challenge, expected.origin))).toBe(false);
    const other = await authenticator('lemma.example');
    expect(await verifyAssertion(credential, expected, { ...await other.sign(challenge, expected.origin), rawId: device.rawId })).toBe(false);
  });

  it('keeps amounts shown across views after the passkey, until the app is left or Hide is pressed', async () => {
    const previous = window.location.href;
    window.history.replaceState(null, '', '/?demo=0&flags=money');
    publishAuth({ id: 'n302-owner' });
    const device = await authenticator(location.hostname);
    let fail = false;
    const get = vi.fn(async ({ publicKey }: { publicKey: { challenge: Uint8Array } }) => {
      const signed = await device.sign(publicKey.challenge, location.origin, fail ? { flags: 0x01 } : {});
      return { rawId: signed.rawId.slice().buffer, response: { clientDataJSON: signed.clientDataJSON.slice().buffer,
        authenticatorData: signed.authenticatorData.slice().buffer, signature: signed.signature.slice().buffer } };
    });
    vi.stubGlobal('navigator', { ...navigator, credentials: { get } });
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    try {
      expect(hasAmountPasskey()).toBe(false);
      expect(await confirmAmountPasskey()).toBe(false);
      localStorage.setItem('lemma.money.amount-passkey.v1.n302-owner', JSON.stringify({ kind: 'passkey', id: b64url(device.rawId),
        key: btoa(String.fromCharCode(...device.spki)), alg: -7 }));
      expect(hasAmountPasskey()).toBe(true);

      expect(await confirmAmountPasskey()).toBe(true);
      expect(get).toHaveBeenCalledTimes(1);
      expect(amountsRevealed()).toBe(true);
      concealAmounts();
      expect(amountsRevealed()).toBe(false);

      expect(await confirmAmountPasskey()).toBe(true);
      visibility.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(amountsRevealed()).toBe(false);
      visibility.mockReturnValue('visible');

      fail = true;
      expect(await confirmAmountPasskey()).toBe(false);
      expect(amountsRevealed()).toBe(false);

      fail = false;
      expect(await confirmAmountPasskey()).toBe(true);
      publishAuth({ id: 'n302-other-owner' });
      expect(amountsRevealed()).toBe(false);
      expect(hasAmountPasskey()).toBe(false);
      publishAuth({ id: 'n302-owner' });
      removeAmountPasskey();
      expect(hasAmountPasskey()).toBe(false);
    } finally {
      visibility.mockRestore();
      localStorage.removeItem('lemma.money.amount-passkey.v1.n302-owner');
      publishAuth(null);
      window.history.replaceState(null, '', previous);
    }
  });

  it('never offers a passkey for demo data', async () => {
    const previous = window.location.href;
    window.history.replaceState(null, '', '/?demo=1&flags=money');
    try { expect(await probeAmountPasskey()).toBe(false); }
    finally { window.history.replaceState(null, '', previous); }
  });
});

describe('N302 · the cash chart fits its card', () => {
  it('uses one row, then two, then thins the dates, and is never wider than the card', () => {
    const labels = [36, 22, 24, 46, 34, 27, 36];
    const wide = layoutDates(400, labels);
    expect(wide).toMatchObject({ width: 400, stagger: false });
    expect(wide.hidden.size).toBe(0);
    const staggered = layoutDates(220, labels);
    expect(staggered).toMatchObject({ width: 220, stagger: true });
    expect(staggered.hidden.size).toBe(0);
    const thin = layoutDates(150, labels.map(width => width * 2));
    expect(thin.width).toBe(150);
    expect(thin.stagger).toBe(false);
    expect(thin.hidden.has(0)).toBe(false);
    expect(thin.hidden.has(labels.length - 1)).toBe(false);
    expect(thin.hidden.size).toBeGreaterThan(0);
    for (const available of [80, 120, 200, 260, 320]) expect(layoutDates(available, labels.map(width => width * 3)).width).toBe(available);
  });
  it('keeps the first and last dates when thinning', () => {
    expect(thinnedDates(7, 2)).toEqual([0, 2, 4, 6]);
    expect(thinnedDates(8, 2)).toEqual([0, 2, 4, 7]);
    expect(thinnedDates(8, 3)).toEqual([0, 3, 7]);
    expect(thinnedDates(1, 2)).toEqual([0]);
  });
});
