import {verifyEnrolledP256} from '../../../src/features/security/rules/signature.ts';
import {isObject,uuid,type JsonObject} from './life-schema.ts';

const grantDomain = 'org.lemma.browser.rules/site-grant/v1';
const approvalDomain = 'org.lemma.browser.rules/site-grant-approval/v1';
const ruleId = /^[a-z0-9_-]{1,64}$/;
const epoch = /^(?:0|[1-9][0-9]{0,11})$/;
const untilRevoked = 253_402_300_799;
const encoder = new TextEncoder();

/** B27's exact LF-terminated ASCII statement and two enrolled P-256 signatures. */
export async function verifySiteGrant(owner: string, command: JsonObject, answer: JsonObject, completedAt: string,
  enrollment: unknown, context: 'request' | 'snapshot' = 'request') {
  const {proof} = answer;
  if (!isObject(enrollment) || !isObject(proof) || !isObject(command.args) || typeof command.issued_at !== 'string') return null;
  const {rulesPublicKey,rulesKeyId,approvalPublicKey,approvalKeyId,approvalEnrollmentId,defaultsRevision} = enrollment;
  const {statement,signature_base64,passkey_signature_base64,approval_key_id} = proof;
  if (typeof rulesPublicKey !== 'string' || typeof rulesKeyId !== 'string' ||
      typeof approvalPublicKey !== 'string' || typeof approvalKeyId !== 'string' ||
      typeof approvalEnrollmentId !== 'string' || !uuid.test(approvalEnrollmentId) ||
      rulesKeyId === approvalKeyId || rulesPublicKey === approvalPublicKey || approval_key_id !== approvalKeyId ||
      typeof statement !== 'string' || typeof signature_base64 !== 'string' || typeof passkey_signature_base64 !== 'string') return null;

  const lines = statement.split('\n');
  const [domain,grantId,ownerId,phoneId,origin,group,duration,sessionId,issued,expires,revision] = lines;
  if (lines.length !== 12 || lines[11] !== '' || domain !== grantDomain ||
      !ruleId.test(grantId) || !ruleId.test(ownerId) || !ruleId.test(phoneId) ||
      !/^[0-9a-f]{64}$/.test(revision) || !epoch.test(issued) || !epoch.test(expires) ||
      grantId !== answer.grant_id || ownerId !== owner.toLowerCase() || phoneId !== command.device_id ||
      origin !== (context === 'request' ? command.args.origin : answer.origin) || duration !== answer.duration || revision !== defaultsRevision ||
      (group === 'reference' ? answer.level !== 'read-only' : group !== 'general' || answer.level !== 'everyday')) return null;

  const from = Number(issued), until = Number(expires);
  const queued = Date.parse(command.issued_at) / 1_000;
  const completed = Date.parse(completedAt) / 1_000;
  const now = Math.floor(Date.now() / 1_000);
  if (!Number.isFinite(queued) || !Number.isFinite(completed) || (context === 'request' && from < queued) || from > completed || from > now ||
      completed >= until || now >= until || until <= from) return null;
  if (duration === 'session') {
    if (!ruleId.test(sessionId) || (context === 'request' && sessionId !== command.session_id) || until - from > 86_400) return null;
  } else if (duration !== 'until-revoked' || sessionId !== '' || until !== untilRevoked) return null;

  const [rulesVerified,approvalVerified] = await Promise.all([
    verifyEnrolledP256(rulesPublicKey,rulesKeyId,signature_base64,encoder.encode(statement)),
    verifyEnrolledP256(approvalPublicKey,approvalKeyId,passkey_signature_base64,
      encoder.encode(`${approvalDomain}\n${approvalKeyId}\n${statement}`)),
  ]);
  return rulesVerified && approvalVerified ? {rulesKeyId,approvalKeyId,approvalEnrollmentId} : null;
}
