import {isNative} from '../../../platform/native';
import {platformPort, type PlatformPort} from '../../../platform/port';
import type {NativeRuleChange} from '../../../platform/bridge';
import {authGeneration} from '../../../data/authBoundary';
import type {RuleChange, RuleProof} from './model';

export function phoneRules(port: PlatformPort = platformPort, android = isNative()) {
  const available = () => android && port.discover().methods.some(method => method === 'rulesSet');
  return {
    available,
    async authorize(change: RuleChange): Promise<RuleProof> {
      if (!available()) throw new Error('Change this on your phone.');
      const generation = authGeneration();
      const native = await port.native();
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      const {target, action, scope, decision} = change;
      const request: NativeRuleChange = {target, actionClass: action, scope: scope === 'session' ? 'session' : 'all', decision};
      const result = await native.rulesSet({changes:[request]});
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
