import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {liveClient} from '../../../data/live/client';
import {securityRpc} from '../data';
import {decisionsFor, loosens, type RuleChange, type RuleDecision, type RuleSnapshot} from './model';
import {phoneRules} from './phone';
import {ruleRevisionFor, saveSignedRule} from './save';

const example: RuleSnapshot = {
  revision: '', defaultsRevision: null, sessionId: null, sessionRevision: null, targets: [],
  browserSafety: {smsCodes: true, passwordFill: true},
};

export function useRulesPolicy(generation: number, demo: boolean) {
  const cache = useQueryClient();
  const queryKey = ['life-site-rules', generation, demo] as const;
  const queryFn = ({signal}: {signal: AbortSignal}) => demo ? example : securityRpc<RuleSnapshot>('life_site_rules_snapshot', {}, signal);
  const rules = useQuery({queryKey, queryFn});
  const phone = phoneRules();
  const changeRule = useMutation({
    async mutationFn({change, prior}: {change: RuleChange; prior: RuleDecision | null}) {
      const owner = authOwner();
      if (demo || generation !== authGeneration() || !owner) throw new Error('The signed-in account changed.');
      const decisions = decisionsFor(change.action);
      if ((prior !== null && !decisions.includes(prior)) || !decisions.includes(change.decision)) throw new Error('This choice is unavailable.');
      if (!loosens(prior, change.decision)) {
        const result = await securityRpc<{applied: boolean}>('life_site_rule_tighten', {p_change: change});
        if (!result.applied) throw new Error('This rule changed. Check its current decision.');
        return;
      }
      await saveSignedRule({owner, generation, change, authorize: candidate => phone.authorize(candidate, prior),
        async upload(proof) {
          const {data: receipt, error} = await liveClient().functions.invoke('mcp/life/rules', {
            body: {expectedOwner: owner, change, proof},
          });
          return !error && receipt?.applied === true;
        },
        refresh: () => cache.fetchQuery({queryKey, queryFn, staleTime: 0}),
      });
    },
    async onSettled() { await cache.invalidateQueries({queryKey}); },
  });
  const lastEdit = changeRule.variables;
  const retry = lastEdit && rules.data && ruleRevisionFor(rules.data, lastEdit.change) === lastEdit.change.revision ? lastEdit : null;
  return {rules, changeRule, canLoosen: phone.available() && !!rules.data?.defaultsRevision, retry};
}
