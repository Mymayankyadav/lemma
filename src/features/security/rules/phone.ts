import {isNative} from '../../../platform/native';
import {platformPort, type PlatformPort} from '../../../platform/port';
import type {RuleChange, RuleProof} from './model';

export type NativeRuleChange = Pick<RuleChange, 'targetKind' | 'target' | 'action' | 'scope' | 'decision'>;
export type NativeRulesSetResult = {ok: true; changes: RuleProof[]} | {ok: false; error: string};

export function phoneRules(port: PlatformPort = platformPort, android = isNative()) {
  const available = () => android && (port.discover().methods as readonly string[]).includes('rulesSet');
  return {
    available,
    async authorize(change: RuleChange): Promise<RuleProof> {
      if (!available()) throw new Error('Change this on your phone.');
      const target = await port.native();
      const rulesSet = Reflect.get(target, 'rulesSet') as ((options: {changes: NativeRuleChange[]}) => Promise<NativeRulesSetResult>) | undefined;
      if (typeof rulesSet !== 'function') throw new Error('Change this on your phone.');
      const {targetKind, target: ruleTarget, action, scope, decision} = change;
      const result = await rulesSet.call(target,{changes: [{targetKind, target: ruleTarget, action, scope, decision}]});
      const proof = result?.ok && Array.isArray(result.changes) && result.changes.length === 1 ? result.changes[0] : null;
      if (!proof || typeof proof.statement !== 'string' || typeof proof.signature !== 'string') {
        throw new Error('The phone did not authorize this change.');
      }
      return {statement: proof.statement, signature: proof.signature};
    },
  };
}
