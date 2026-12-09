import {useEffect, useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {liveClient} from '../../../data/live/client';
import {securityRpc} from '../data';
import {decisionsFor, loosens, type RuleAction, type RuleChange, type RuleChoice,
  type RuleDecision, type RuleSnapshot} from './model';
import {phoneRules} from './phone';
import {ruleRevisionFor, saveSignedRule} from './save';

const example: RuleSnapshot = {
  revision: '', defaultsRevision: null, sessionId: null, sessionRevision: null, targets: [],
  browserSafety: {smsCodes: true, passwordFill: true},
};

type PhoneEdit = {scope: string; change: RuleChange; acknowledged: boolean};
type RuleEdit = {change: RuleChange; effectivePrior: RuleDecision | null; scopedPrior: RuleDecision | null};

function phoneEditScope(generation: number, snapshot?: RuleSnapshot) {
  const owner = authOwner();
  if (!owner || generation !== authGeneration() || !snapshot) return null;
  return JSON.stringify([owner, generation, snapshot.revision, snapshot.defaultsRevision, snapshot.sessionId, snapshot.sessionRevision]);
}

function phoneEditKey(scope: string, rule: Omit<RuleChange, 'decision'>) {
  return JSON.stringify([scope, rule.targetKind, rule.target, rule.action, rule.scope, rule.sessionId, rule.revision]);
}

export function ruleChoiceFor(target: RuleSnapshot['targets'][number], scope: RuleChange['scope'], action: RuleAction) {
  const scoped = target[scope].find(choice => choice.action === action);
  const row: RuleChoice | undefined = scoped ?? target.permanent.find(choice => choice.action === action);
  const exact = scoped && 'browserScopedDecision' in scoped ? scoped.browserScopedDecision : scoped?.scopedDecision;
  const scopedPrior = exact === undefined ? scoped?.decision ?? null : exact;
  return {row, scopedPrior};
}

function activePhoneEdit(edit: PhoneEdit, scope: string | null, snapshot?: RuleSnapshot) {
  if (!snapshot || edit.scope !== scope || ruleRevisionFor(snapshot, edit.change) !== edit.change.revision) return false;
  const {targetKind, target, action, scope: ruleScope} = edit.change;
  const row = snapshot.targets.find(row => row.kind === targetKind && row.target === target);
  return !!row && (ruleChoiceFor(row, ruleScope, action).row?.decision ?? null) === null;
}

export function browserRulesQuery(generation: number, demo: boolean) {
  const queryKey = ['life-site-rules', generation, demo] as const;
  const queryFn = ({signal}: {signal: AbortSignal}) => demo ? example : securityRpc<RuleSnapshot>('life_site_rules_snapshot', {}, signal);
  return {queryKey, queryFn};
}

export function useRulesPolicy(generation: number, demo: boolean, enabled = true) {
  const cache = useQueryClient();
  const {queryKey, queryFn} = browserRulesQuery(generation, demo);
  const rules = useQuery({queryKey, queryFn, enabled});
  const {data, isError, fetchStatus} = rules;
  const [phoneEdits, setPhoneEdits] = useState(() => new Map<string, PhoneEdit>());
  const phone = phoneRules();
  const sessionReady = fetchStatus === 'idle' && !isError;
  const scope = demo ? null : phoneEditScope(generation, data);
  useEffect(() => {
    setPhoneEdits(current => {
      const active = new Map([...current].filter(([, edit]) => activePhoneEdit(edit, scope, data)));
      return active.size === current.size ? current : active;
    });
  }, [data, scope]);
  const changeRule = useMutation({
    onMutate({change}: RuleEdit) {
      if (!scope) return;
      const edit: PhoneEdit = {scope, change, acknowledged: false};
      const key = phoneEditKey(scope, change);
      setPhoneEdits(current => new Map(current).set(key, edit));
      return edit;
    },
    async mutationFn({change, effectivePrior, scopedPrior}: RuleEdit) {
      const owner = authOwner();
      if (demo || generation !== authGeneration() || !owner) throw new Error('The signed-in account changed.');
      if (!decisionsFor(change.action).includes(change.decision)) throw new Error('This choice is unavailable.');
      if (!loosens(effectivePrior, change.decision)) {
        const result = await securityRpc<{applied: boolean}>('life_site_rule_tighten', {p_change: change});
        if (!result.applied) throw new Error('This rule changed. Check its current decision.');
        return false;
      }
      const result = await saveSignedRule({owner, generation, change, signingWindow: data?.signingWindow,
        snapshotReceivedAt: rules.dataUpdatedAt,
        authorize(candidate) {
          const latest = cache.getQueryData<RuleSnapshot>(queryKey);
          if (!latest || ruleRevisionFor(latest, candidate) !== candidate.revision) {
            throw new Error('This rule changed. Check its current decision.');
          }
          return phone.authorize(candidate, scopedPrior, async (device, revision) => {
            const recorded = await securityRpc<boolean>('life_site_rule_phone_revision', {
              p_device: device, p_session: candidate.sessionId, p_revision: revision,
            });
            if (!recorded) throw new Error('The phone rule revision could not be saved.');
          });
        },
        async upload(proof) {
          const {data: receipt, error} = await liveClient().functions.invoke('mcp/life/rules', {
            body: {expectedOwner: owner, change, proof},
          });
          return !error && receipt?.applied === true;
        },
        confirm: proof => securityRpc<boolean>('life_site_rule_accepted', {p_change: change, p_proof: proof}),
        refresh: () => cache.fetchQuery({queryKey, queryFn, staleTime: 0}),
      });
      return result === 'phone';
    },
    async onSettled(acknowledged, _error, _variables, edit) {
      await cache.invalidateQueries({queryKey});
      if (!edit) return;
      const snapshot = cache.getQueryData<RuleSnapshot>(queryKey);
      const keep = acknowledged && activePhoneEdit(edit, phoneEditScope(generation, snapshot), snapshot);
      const key = phoneEditKey(edit.scope, edit.change);
      setPhoneEdits(current => {
        if (current.get(key) !== edit) return current;
        const next = new Map(current);
        if (keep) next.set(key, {...edit, acknowledged: true});
        else next.delete(key);
        return next;
      });
    },
  });
  const lastEdit = changeRule.variables;
  const retry = lastEdit && data && (lastEdit.change.scope === 'permanent' || sessionReady) &&
    ruleRevisionFor(data, lastEdit.change) === lastEdit.change.revision ? lastEdit : null;

  function acknowledgedDecision(rule: Omit<RuleChange, 'decision'>) {
    const edit = scope ? phoneEdits.get(phoneEditKey(scope, rule)) : undefined;
    return edit?.acknowledged ? edit.change.decision : null;
  }

  return {rules, changeRule, retry, sessionReady, acknowledgedDecision, phoneAvailable: phone.available,
    canLoosen: phone.available() && !!data?.defaultsRevision};
}
