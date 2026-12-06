import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {liveClient} from '../../../data/live/client';
import {securityRpc} from '../data';
import {decisionsFor, loosens, type RuleChange, type RuleDecision, type RuleSnapshot} from './model';
import {phoneRules} from './phone';

const example: RuleSnapshot = {
  revision: '', defaultsRevision: null, sessionId: null, sessionRevision: null, targets: [],
  browserSafety: {smsCodes: true, passwordFill: true},
};

export function useRulesPolicy(generation: number, demo: boolean) {
  const cache = useQueryClient();
  const queryKey = ['life-site-rules', generation, demo] as const;
  const rules = useQuery({
    queryKey,
    queryFn: ({signal}) => demo ? example : securityRpc<RuleSnapshot>('life_site_rules_snapshot', {}, signal),
  });
  const phone = phoneRules();
  const changeRule = useMutation({
    async mutationFn({change, prior}: {change: RuleChange; prior: RuleDecision}) {
      const owner = authOwner();
      if (demo || generation !== authGeneration() || !owner) throw new Error('The signed-in account changed.');
      const decisions = decisionsFor(change.action);
      if (!decisions.includes(prior) || !decisions.includes(change.decision)) throw new Error('This choice is unavailable.');
      if (!loosens(prior, change.decision)) {
        const result = await securityRpc<{applied: boolean}>('life_site_rule_tighten', {p_change: change});
        if (!result.applied) throw new Error('This rule changed. Check its current decision.');
        return;
      }
      const proof = await phone.authorize(change);
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      const {data: receipt, error} = await liveClient().functions.invoke('mcp/life/rules', {
        body: {expectedOwner: owner, change, proof},
      });
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      if (error || receipt?.applied !== true) throw new Error('The rule change could not be verified.');
    },
    async onSettled() { await cache.invalidateQueries({queryKey}); },
  });
  return {rules, changeRule, canLoosen: phone.available() && !!rules.data?.defaultsRevision};
}
