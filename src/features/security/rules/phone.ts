import {isNative} from '../../../platform/native';
import {platformPort, type PlatformPort} from '../../../platform/port';
import type {NativeRuleChange} from '../../../platform/bridge';
import {authGeneration} from '../../../data/authBoundary';
import {decisions, loosens, type RuleChange, type RuleProof} from './model';

export const phoneDecisionUnavailable = 'The phone signs looser decisions. You can block this action here.';

export function phoneRules(port: PlatformPort = platformPort, android = isNative()) {
  const available = () => android && port.life.supports('rulesGet') && port.life.supports('rulesSet');
  return {
    available,
    async authorize(change: RuleChange): Promise<RuleProof> {
      if (!available()) throw new Error('Change this on your phone.');
      const generation = authGeneration();
      const {action, scope, decision} = change;
      const current = await port.life.rulesGet();
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      // The bridge's view omits scope, but returns the exact native target spelling.
      const matching = current.ok ? current.rules.filter(row => row?.actionClass === action &&
        typeof row.target === 'string' && (row.target === change.target ||
          (change.targetKind === 'site' && 'https://' + row.target === change.target))) : [];
      const targets = new Set(matching.map(row => row.target));
      const [target] = targets;
      if (targets.size !== 1 || !target) throw new Error('The phone could not match this rule.');
      if (!matching.every(row => decisions.includes(row.decision) && loosens(row.decision, decision))) {
        throw new Error(phoneDecisionUnavailable);
      }
      const request: NativeRuleChange = {target, actionClass: action, scope: scope === 'session' ? 'session' : 'all', decision};
      const result = await port.life.rulesSet({changes:[request]});
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      const applied = result?.ok === true && result.applied === 1 && Array.isArray(result.changes) && result.changes.length === 1 ?
        result.changes[0] : null;
      const proof = applied?.policyEdit;
      if (!applied || applied.target !== target || applied.actionClass !== action || applied.scope !== request.scope ||
          applied.decision !== decision || typeof proof?.statement !== 'string' || typeof proof.signatureBase64 !== 'string') {
        throw new Error('The phone did not authorize this change.');
      }
      return {statement: proof.statement, signature: proof.signatureBase64};
    },
  };
}
