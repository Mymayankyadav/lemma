import {decisions, fixedActions, loosens, ruleActions, type RuleAction, type RuleChange, type RuleDecision, type RuleProof} from './model.ts';

const domain = 'org.lemma.browser.rules/policy-edit/v1';
const id = /^[a-z0-9_-]{1,64}$/;
const digest = /^[0-9a-f]{64}$/;
const epoch = /^(0|[1-9][0-9]{0,11})$/;
const base64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const p256Order = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const compressedP256 = /^0[23][0-9a-f]{64}$/;

export type RulesAuthority = {
  keyId: string;
  ownerId: string;
  phoneId: string;
  publicKey: string;
  editRevision: string;
  lastSignedPhoneRevision: string | null;
  reportedPhoneRevision: string | null;
  sessionStartedAt: number | null;
  defaultsRevision: string;
  priorDecision: RuleDecision | null;
};

function decode(value: string): Uint8Array<ArrayBuffer> | null {
  if (value.length > 128 || !base64.test(value)) return null;
  const decoded = atob(value);
  return btoa(decoded) === value ? Uint8Array.from(decoded, byte => byte.charCodeAt(0)) : null;
}

function exactOrigin(value: string) {
  if (!/^https:\/\/[a-z0-9.-]+(?::[1-9][0-9]{0,4})?$/.test(value)) return false;
  try {
    const url = new URL(value);
    const labels = url.hostname.split('.');
    return url.origin === value && url.hostname.length <= 253 && labels.length >= 2 &&
      labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
      /^[a-z]/.test(labels.at(-1) ?? '');
  } catch { return false; }
}

// Web Crypto accepts the two fixed-width scalars. Decode only minimal DER.
function signatureScalars(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (der.length < 8 || der.length > 72 || der[0] !== 0x30 || der[1] !== der.length - 2) return null;
  const raw = new Uint8Array(64);
  let at = 2;
  for (const offset of [0,32]) {
    const length = der[at + 1];
    const start = at + 2;
    const end = start + length;
    if (der[at] !== 0x02 || length < 1 || length > 33 || end > der.length || (der[start] & 0x80) ||
        (length > 1 && der[start] === 0 && (der[start + 1] & 0x80) === 0)) return null;
    const scalar = der.slice(der[start] === 0 ? start + 1 : start, end);
    let number = 0n;
    for (const byte of scalar) number = (number << 8n) | BigInt(byte);
    if (number === 0n || number >= p256Order || scalar.length > 32) return null;
    raw.set(scalar, offset + 32 - scalar.length);
    at = end;
  }
  return at === der.length ? raw : null;
}

/** A5's key ID hashes the canonical SPKI of the enrolled SEC1 point. */
export async function verifyEnrolledP256(point: string, keyId: string, signature: string, message: Uint8Array<ArrayBuffer>) {
  if (!compressedP256.test(point) || !digest.test(keyId)) return false;
  const der = decode(signature);
  const raw = der && signatureScalars(der);
  if (!raw) return false;
  const bytes = Uint8Array.from({length: 33}, (_,index) => Number.parseInt(point.slice(index*2,index*2+2),16));
  try {
    const publicKey = await crypto.subtle.importKey('raw',bytes,{name:'ECDSA',namedCurve:'P-256'},true,['verify']);
    const spki = await crypto.subtle.exportKey('spki',publicKey);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',spki));
    if (Array.from(hash,byte => byte.toString(16).padStart(2,'0')).join('') !== keyId) return false;
    // Deno can retain the compressed bytes on raw import, while its ECDSA
    // verifier requires an uncompressed point. SPKI import normalizes the key.
    const normalized = await crypto.subtle.importKey('spki',spki,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},normalized,raw,message);
  } catch { return false; }
}

export async function verifyRuleEdit(proof: RuleProof, change: RuleChange, authority: RulesAuthority,
  now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (typeof proof.statement !== 'string' || proof.statement.length > 1024 || typeof proof.signature !== 'string') return false;
  const parts = proof.statement.split('\n');
  if (parts.length !== 15 || parts[14] !== '') return false;
  const [tag,key,owner,phone,revision,defaults,kind,target,action,scope,previous,requested,issued,expires] = parts;
  if (tag !== domain || !digest.test(key) || !id.test(owner) || !id.test(phone) ||
      !digest.test(revision) || !digest.test(defaults) || !epoch.test(issued) || !epoch.test(expires)) return false;
  if (kind !== change.targetKind || target !== change.target || action !== change.action || scope !== change.scope ||
      (kind === 'site' ? !exactOrigin(target) : kind !== 'group' || !id.test(target)) ||
      !Object.hasOwn(ruleActions, action) || fixedActions.has(action as RuleAction) ||
      (scope !== 'permanent' && scope !== 'session') || (scope === 'session') !== Boolean(change.sessionId)) return false;
  if (key !== authority.keyId || owner !== authority.ownerId || phone !== authority.phoneId ||
      change.revision !== authority.editRevision || defaults !== authority.defaultsRevision ||
      (authority.lastSignedPhoneRevision !== null && revision <= authority.lastSignedPhoneRevision) ||
      (authority.reportedPhoneRevision !== null && revision < authority.reportedPhoneRevision) ||
      (authority.priorDecision !== null && previous !== authority.priorDecision) ||
      requested !== change.decision || !decisions.includes(requested as RuleDecision) ||
      !decisions.includes(previous as RuleDecision) || !loosens(previous as RuleDecision, requested as RuleDecision)) return false;
  const from = Number(issued), until = Number(expires);
  if (from > now || now >= until || until - from > 300 ||
      (authority.sessionStartedAt !== null && from < authority.sessionStartedAt)) return false;

  return verifyEnrolledP256(authority.publicKey,key,proof.signature,new TextEncoder().encode(proof.statement));
}
