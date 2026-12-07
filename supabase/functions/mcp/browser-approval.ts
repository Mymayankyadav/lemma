import {verifyEnrolledP256} from '../../../src/features/security/rules/signature.ts';
import {isObject, type JsonObject} from './life-schema.ts';

export type BrowserApproval = {
  enrollment_id:string;key_id:string;frame_json:string;signature_der_base64:string;
};
export type StoredBrowserApproval = Omit<BrowserApproval, 'frame_json'> & {
  frame_sha256:string;nonce_sha256:string;issued_at_ms:number;
};
type ApprovalFrame = {
  issuedAtMs:number;nonce:string;field:string;session:string;
  summary?:JsonObject;summarySha256?:string;
};
const encoder = new TextEncoder();
const hex = /^[0-9a-f]{64}$/;
const actions = new Set(['order','send','account.create','account.change','delete','secret.fill.code','secret.fill.password']);
const keys = (value: JsonObject, required: string[], optional: string[] = []) =>
  required.every(key => Object.hasOwn(value,key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const text = (value: unknown, maximum = 512, allowEmpty = false, multiline = false): value is string =>
  typeof value === 'string' && value.length <= maximum && value.isWellFormed() &&
  (allowEmpty || value.trim().length > 0) && !/[\p{Cc}\p{Cf}]/u.test(multiline ? value.replace(/[\r\n]/g,'') : value);
const identifier = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const list = (value: unknown, allowEmpty = false) =>
  Array.isArray(value) && (allowEmpty || value.length > 0) && value.length <= 40 && value.every(item => text(item));

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
  return Array.from(digest,byte => byte.toString(16).padStart(2,'0')).join('');
}

/** A18/B25 canonical JSON. Comparing the original text also rejects duplicate members. */
export function canonicalApprovalJson(value: unknown, depth = 0): string | null {
  if (depth > 16) return null;
  if (value === null) return 'null';
  if (typeof value === 'string') return value.isWellFormed() && !value.includes('\0') ? JSON.stringify(value) : null;
  if (typeof value === 'boolean' || integer(value)) return JSON.stringify(value);
  if (Array.isArray(value)) {
    const items = value.map(item => canonicalApprovalJson(item,depth+1));
    return items.some(item => item === null) ? null : `[${items.join(',')}]`;
  }
  if (!isObject(value)) return null;
  const fields = Object.keys(value).sort();
  if (fields.some(key => !/^[A-Za-z][A-Za-z0-9]*$/.test(key))) return null;
  const entries = fields.map(key => {
    const item = canonicalApprovalJson(value[key],depth+1);
    return item === null ? null : `${JSON.stringify(key)}:${item}`;
  });
  return entries.some(entry => entry === null) ? null : `{${entries.join(',')}}`;
}

function validDetails(action: string, details: JsonObject, summary: JsonObject): boolean {
  switch (action) {
    case 'order': return keys(details,['items','total','paymentLabel','deliveryLabel']) && list(details.items) &&
      text(details.total) && text(details.paymentLabel) && text(details.deliveryLabel);
    case 'send': return keys(details,['to','cc','bcc','subject','firstLines','bodySha256']) &&
      list(details.to,true) && list(details.cc,true) && list(details.bcc,true) &&
      [details.to,details.cc,details.bcc].some(recipients => Array.isArray(recipients) && recipients.length > 0) &&
      text(details.subject,512,true) && text(details.firstLines,4096,true,true) &&
      details.firstLines.split(/\r\n|[\r\n]/).length <= 3 && typeof details.bodySha256 === 'string' && hex.test(details.bodySha256);
    case 'account.create': return keys(details,['account']) && text(details.account);
    case 'account.change': return typeof details.masked === 'boolean' && text(details.setting) &&
      (details.masked ? keys(details,['setting','masked']) && typeof summary.requestCommitment === 'string' :
        keys(details,['setting','masked','value']) && text(details.value,512,true));
    case 'delete': return keys(details,['objects']) && list(details.objects);
    case 'secret.fill.code': return keys(details,['sender','receivedAtMs']) && text(details.sender,160) && integer(details.receivedAtMs) &&
      details.receivedAtMs <= Number.MAX_SAFE_INTEGER-600000;
    case 'secret.fill.password': return keys(details,[]);
    default: return false;
  }
}

/** An optional precise step time must be inside or before the signed completion second. */
export function browserPerformedAt(value: unknown, completedAt: unknown): number | null {
  const completed = typeof completedAt === 'string' ? Date.parse(completedAt) : NaN;
  if (!Number.isFinite(completed)) return null;
  if (value === undefined) return completed;
  if (typeof value !== 'string') return null;
  const performed = Date.parse(value);
  if (!Number.isFinite(performed) || performed >= completed+1000 ||
      (new Date(performed).toISOString() !== value && new Date(performed).toISOString().replace('.000Z','Z') !== value)) return null;
  return performed;
}

const nativeField = /^e[1-9][0-9]{0,10}$/;
const nativeSnapshot = /^[0-9-]{5,40}:[1-9][0-9]{0,10}$/;
const canonicalUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** B23 signs the flat renderer ticket. It has an expiry, but no issue timestamp. */
function secureFillFrame(frame: JsonObject, origin: string, action: unknown, performed: number, precise: boolean): ApprovalFrame | null {
  if (!keys(frame,['action','arrivalMillis','expiresAtMillis','field','kind','origin','sender','session','snapshot','step','tab','target','version']) ||
      !isObject(action) || action.kind !== 'secure_fill' || !['code','password'].includes(String(frame.kind)) ||
      frame.kind !== action.fill_kind || frame.action !== `secret.fill.${frame.kind}` || frame.version !== 1 ||
      frame.origin !== origin || typeof frame.field !== 'string' || !nativeField.test(frame.field) ||
      typeof frame.session !== 'string' || !canonicalUuid.test(frame.session) ||
      typeof frame.step !== 'string' || !canonicalUuid.test(frame.step) || !identifier(frame.tab) ||
      typeof frame.snapshot !== 'string' || !nativeSnapshot.test(frame.snapshot) ||
      typeof frame.target !== 'string' || !/^[0-9]{1,19}\/[0-9]{1,19}\/[0-9]{1,10}$/.test(frame.target) ||
      !integer(frame.expiresAtMillis) || frame.expiresAtMillis <= performed) return null;
  // Without performed_at the A5 receipt supplies its completion second. Find
  // the earliest instant in that second permitted by all signed B23 deadlines.
  let earliest = Math.max(performed,frame.expiresAtMillis-60000);
  if (frame.kind === 'code') {
    if (typeof frame.sender !== 'string' || frame.sender.length === 0 || !text(frame.sender,80,true) ||
        !integer(frame.arrivalMillis)) return null;
    earliest = Math.max(earliest,frame.arrivalMillis);
    if (earliest-frame.arrivalMillis >= 600000) return null;
  } else if (frame.arrivalMillis !== null || frame.sender !== null) return null;
  if (earliest > performed + (precise ? 0 : 999) || earliest >= frame.expiresAtMillis) return null;
  return {issuedAtMs:earliest,nonce:frame.step,field:frame.field,session:frame.session};
}

export function browserApprovalFrame(proof: BrowserApproval, origin: string, action: unknown,
  completedAt: unknown, performedAt?: unknown): ApprovalFrame | null {
  if (typeof proof.frame_json !== 'string' || encoder.encode(proof.frame_json).length > 262144) return null;
  let frame: unknown;
  try {frame = JSON.parse(proof.frame_json);} catch {return null;}
  if (!isObject(frame) || canonicalApprovalJson(frame) !== proof.frame_json ||
      URL.parse(origin)?.origin !== origin || !origin.startsWith('https://')) return null;
  const performed = browserPerformedAt(performedAt,completedAt);
  if (performed === null) return null;
  if (Object.hasOwn(frame,'expiresAtMillis')) return encoder.encode(proof.frame_json).length <= 4096
    ? secureFillFrame(frame,origin,action,performed,performedAt !== undefined) : null;
  if (!keys(frame,['type','version','issuedAtMs','expiresAtMs','nonce','summary','summarySha256']) ||
      frame.type !== 'lemma.browser.step-approval' || frame.version !== 1 ||
      !integer(frame.issuedAtMs) || !integer(frame.expiresAtMs) || frame.expiresAtMs-frame.issuedAtMs !== 60000 ||
      typeof frame.nonce !== 'string' || !/^[0-9a-f]{32}$/.test(frame.nonce) ||
      typeof frame.summarySha256 !== 'string' || !hex.test(frame.summarySha256) || !isObject(frame.summary)) return null;
  const summary = frame.summary;
  if (!keys(summary,['sessionId','stepId','tabId','origin','element','action','details'],['requestCommitment']) ||
      !identifier(summary.sessionId) || !identifier(summary.stepId) || !identifier(summary.tabId) ||
      summary.origin !== origin ||
      !isObject(summary.element) || !keys(summary.element,['ref','snapshotId']) ||
      typeof summary.element.ref !== 'string' || !nativeField.test(summary.element.ref) ||
      typeof summary.element.snapshotId !== 'string' || !nativeSnapshot.test(summary.element.snapshotId) ||
      typeof summary.action !== 'string' || !actions.has(summary.action) || !isObject(summary.details) ||
      (summary.requestCommitment !== undefined && (typeof summary.requestCommitment !== 'string' || !hex.test(summary.requestCommitment))) ||
      !validDetails(summary.action,summary.details,summary)) return null;
  if (isObject(action) && action.kind === 'secure_fill') {
    if (summary.action !== `secret.fill.${action.fill_kind}`) return null;
  } else if (summary.action.startsWith('secret.fill.')) return null;
  if (frame.expiresAtMs <= performed ||
      (performedAt === undefined ? frame.issuedAtMs >= performed+1000 : frame.issuedAtMs > performed)) return null;
  // An older quick receipt supplies only the whole batch completion second.
  // The phone still checks the exact code deadline before performing either form.
  if (summary.action === 'secret.fill.code') {
    const received = summary.details.receivedAtMs as number;
    if (received > frame.issuedAtMs || received+600000 <= (performedAt === undefined ? frame.issuedAtMs : performed)) return null;
  }
  return {issuedAtMs:frame.issuedAtMs,nonce:frame.nonce,session:summary.sessionId as string,field:summary.element.ref,
    summary,summarySha256:frame.summarySha256};
}

/** The queued native target and Core session are the ones this owner approved. */
export function queuedApprovalFrame(proof: BrowserApproval, origin: string, command: JsonObject, stepIndex: number,
  completedAt: unknown, performedAt?: unknown): ApprovalFrame | null {
  const step = isObject(command.args) && Array.isArray(command.args.steps) ? command.args.steps[stepIndex] : null;
  if (!isObject(step) || typeof command.issued_at !== 'string') return null;
  const issued = Date.parse(command.issued_at);
  const performed = browserPerformedAt(performedAt,completedAt);
  const frame = browserApprovalFrame(proof,origin,step,completedAt,performedAt);
  return frame && frame.session === command.session_id && frame.field === step.target_ref && performed !== null &&
    performed >= issued && frame.issuedAtMs >= issued ? frame : null;
}

/** Verify the separate per-use key from an owner/device-bound SQL authority. */
export async function verifyBrowserApproval(proof: BrowserApproval, frame: ApprovalFrame, authority: unknown): Promise<boolean> {
  if (!isObject(authority) || authority.enrollment_id !== proof.enrollment_id ||
      typeof authority.approval_key !== 'string' || !/^p256v1:A[g-z0-9_-][A-Za-z0-9_-]{42}$/.test(authority.approval_key) ||
      typeof authority.created_at !== 'string') return false;
  const created = Date.parse(authority.created_at);
  const retired = authority.retired_at === null ? Infinity : typeof authority.retired_at === 'string' ? Date.parse(authority.retired_at) : NaN;
  if (!Number.isFinite(created) || Number.isNaN(retired) || created > frame.issuedAtMs || retired <= frame.issuedAtMs) return false;
  if (frame.summary && await sha256Hex(canonicalApprovalJson(frame.summary)!) !== frame.summarySha256) return false;
  const compressed = atob(authority.approval_key.slice(7).replaceAll('-','+').replaceAll('_','/'));
  const point = Array.from(compressed,byte => byte.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  return verifyEnrolledP256(point,proof.key_id,proof.signature_der_base64,encoder.encode(proof.frame_json));
}

export async function checkedApprovalEvidence(proof: BrowserApproval, frame: ApprovalFrame,
  authority: unknown): Promise<StoredBrowserApproval | null> {
  if (!await verifyBrowserApproval(proof,frame,authority)) return null;
  const [frame_sha256,nonce_sha256] = await Promise.all([sha256Hex(proof.frame_json),sha256Hex(frame.nonce)]);
  return {enrollment_id:proof.enrollment_id,key_id:proof.key_id,signature_der_base64:proof.signature_der_base64,
    frame_sha256,nonce_sha256,issued_at_ms:frame.issuedAtMs};
}
