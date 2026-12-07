import {isNative} from '../../../platform/native';
import {platformPort, type PlatformPort} from '../../../platform/port';
import type {NativeRuleChange} from '../../../platform/bridge';
import {authGeneration} from '../../../data/authBoundary';
import {decisions, loosens, type RuleChange, type RuleDecision, type RuleProof} from './model';

export const phoneDecisionUnavailable = 'The phone signs looser decisions. You can block this action here.';
export const browserRulesUpdate = 'This Android version needs Browser safety signing support to enable this rule.';
export const phoneSessionUnavailable = 'This phone could not verify the selected browser session.';

const phoneId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const policyRevision = /^[0-9a-f]{64}$/;

export function phoneRules(port: PlatformPort = platformPort, android = isNative()) {
  const canReadSession = () => port.life.supports('browserSessions');
  const available = (scope: RuleChange['scope'] = 'permanent') => android &&
    port.life.supports('rulesGet') && port.life.supports('rulesSet') && (scope === 'permanent' || canReadSession());
  return {
    available,
    async authorize(change: RuleChange, scopedPrior: RuleDecision | null = null,
      recordRevision?: (phone: string, revision: string) => Promise<void>): Promise<RuleProof | null> {
      if (!available()) throw new Error('Change this on your phone.');
      const generation = authGeneration();
      const {action, scope, decision, sessionId} = change;
      if (scope === 'session' && (!sessionId || !canReadSession())) throw new Error(phoneSessionUnavailable);
      const current = await port.life.rulesGet();
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      // The bridge's view omits scope, but returns the exact native target spelling.
      const matching = current.ok ? current.rules.filter(row => row?.actionClass === action &&
        typeof row.target === 'string' && (row.target === change.target ||
          (change.targetKind === 'site' && 'https://' + row.target === change.target))) : [];
      const targets = new Set(matching.map(row => row.target));
      const [target] = targets;
      if (current.ok && decision === 'passkey' && !current.rules.some(row => row.actionClass === action)) throw new Error(browserRulesUpdate);
      if (targets.size !== 1 || !target) throw new Error('The phone could not match this rule.');
      // A9 classifies edits to an unset Core rule against its exact scoped
      // policy. The rulesGet view can combine saved and session rows.
      if (scopedPrior !== null) {
        let relevant = change.targetKind === 'group' ? [] : matching;
        if (scope === 'permanent') {
          relevant = relevant.filter(row => row.source !== 'session');
        } else {
          const session = relevant.filter(row => row.source === 'session');
          if (session.length > 0) relevant = session;
        }
        const looser = relevant.length > 0 ? relevant.every(row => decisions.includes(row.decision) && loosens(row.decision, decision)) :
          loosens(scopedPrior, decision);
        if (!looser) throw new Error(phoneDecisionUnavailable);
      }
      const request: NativeRuleChange = {target, actionClass: action, scope: scope === 'session' ? 'session' : 'all', decision};
      async function checkSession() {
        const local = await port.life.browserSessions();
        if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
        const now = Date.now();
        const open = local.ok ? local.sessions.filter(row => row.state !== 'ended' && Date.parse(row.endsAt) > now) : [];
        if (open.length !== 1 || open[0].id !== sessionId) throw new Error(phoneSessionUnavailable);
      }
      if (scope === 'session') await checkSession();
      const result = await port.life.rulesSet({changes:[request]});
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      const success = result?.ok === true && Array.isArray(result.changes);
      if (success && scope === 'session') {
        if (result.sessionId !== undefined && result.sessionId !== sessionId) throw new Error(phoneSessionUnavailable);
        // The pinned A9 response has no session ID. Re-read its current session
        // before confirming the edit or sending a proof to Core.
        await checkSession();
      }
      // An empty successful result for this single request means A9 found the
      // exact scoped native decision already in place.
      if (scopedPrior === null && success && result.applied === 0 && result.changes.length === 0 &&
          Object.keys(result).length === 3 && ['ok', 'applied', 'changes'].every(key => Object.hasOwn(result, key))) return null;
      const applied = success && result.applied === 1 && result.changes.length === 1 ? result.changes[0] : null;
      if (!applied || applied.target !== target || applied.actionClass !== action || applied.scope !== request.scope ||
          applied.decision !== decision) {
        throw new Error('The phone did not authorize this change.');
      }
      if (scopedPrior === null && !Object.hasOwn(applied, 'policyEdit') && !Object.hasOwn(applied, 'sessionException')) {
        if (result.ok && typeof result.phoneId === 'string' && phoneId.test(result.phoneId) &&
            typeof result.policyRevision === 'string' && policyRevision.test(result.policyRevision)) {
          await recordRevision?.(result.phoneId, result.policyRevision);
        }
        return null;
      }
      const proof = applied.policyEdit;
      if (typeof proof?.statement !== 'string' || !proof.statement || typeof proof.signatureBase64 !== 'string' || !proof.signatureBase64) {
        throw new Error('The phone did not authorize this change.');
      }
      return {statement: proof.statement, signature: proof.signatureBase64};
    },
  };
}
