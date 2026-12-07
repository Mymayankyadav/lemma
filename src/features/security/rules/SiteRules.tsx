import {useEffect, useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Lock} from 'lucide-react';
import {Link} from 'react-router';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {liveClient} from '../../../data/live/client';
import {Button, Skeleton} from '../../../ui/v7/components';
import {securityRpc} from '../data';
import {decisions, decisionName, fixedActions, loosens, ruleActions,
  type RuleAction, type RuleChange, type RuleChoice, type RuleDecision, type RuleSnapshot} from './model';
import {phoneDecisionUnavailable, phoneRules, phoneSessionUnavailable} from './phone';
import {ruleRevisionFor, saveSignedRule} from './save';
import {SiteAccess} from './SiteAccess';

const example: RuleSnapshot = {revision: '', defaultsRevision: null, sessionId: null, sessionRevision: null, targets: []};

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

function ruleChoiceFor(target: RuleSnapshot['targets'][number], scope: RuleChange['scope'], action: RuleAction) {
  const scoped = target[scope].find(choice => choice.action === action);
  const row: RuleChoice | undefined = scoped ?? target.permanent.find(choice => choice.action === action);
  const scopedPrior = scoped?.scopedDecision === undefined ? scoped?.decision ?? null : scoped.scopedDecision;
  return {row, scopedPrior};
}

function activePhoneEdit(edit: PhoneEdit, scope: string | null, snapshot?: RuleSnapshot) {
  if (!snapshot || edit.scope !== scope || ruleRevisionFor(snapshot, edit.change) !== edit.change.revision) return false;
  const {targetKind, target, action, scope: ruleScope} = edit.change;
  const row = snapshot.targets.find(row => row.kind === targetKind && row.target === target);
  return !!row && (ruleChoiceFor(row, ruleScope, action).row?.decision ?? null) === null;
}

export function SiteRules({generation, demo, back}: {generation: number; demo: boolean; back: string}) {
  const [pane, setPane] = useState<'permanent' | 'session' | 'access'>('permanent');
  const showAccess = pane === 'access';
  const view = pane === 'session' ? 'session' : 'permanent';
  const cache = useQueryClient();
  const queryKey = ['life-site-rules', generation, demo] as const;
  const queryFn = ({signal}: {signal: AbortSignal}) => demo ? example : securityRpc<RuleSnapshot>('life_site_rules_snapshot', {}, signal);
  const {data, isPending, isError, fetchStatus, refetch} = useQuery({
    queryKey,
    queryFn,
    enabled: !showAccess,
  });
  const [target, selectTarget] = useState('');
  const [phoneEdits, setPhoneEdits] = useState(() => new Map<string, PhoneEdit>());
  const phone = phoneRules();
  const phoneAvailable = phone.available(view);
  const selected = data?.targets.find(row => row.kind + ':' + row.target === target) ?? data?.targets[0];
  const liveSession = view === 'session' ? data?.sessionId : null;
  const revision = view === 'session' ? data?.sessionRevision : data?.revision;
  const checkingSession = view === 'session' && fetchStatus !== 'idle';
  const sessionReady = fetchStatus === 'idle' && !isError;
  const editable = !demo && !isPending && !!revision && (view === 'permanent' || (!!liveSession && sessionReady));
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
      if (generation !== authGeneration() || !owner) throw new Error('The signed-in account changed.');
      if (!loosens(effectivePrior, change.decision)) {
        const result = await securityRpc<{applied: boolean}>('life_site_rule_tighten', {p_change: change});
        if (!result.applied) throw new Error('This rule changed. Check its current decision.');
        return false;
      }
      const result = await saveSignedRule({owner, generation, change, authorize: candidate => phone.authorize(candidate, scopedPrior,
        async (device, revision) => {
          const recorded = await securityRpc<boolean>('life_site_rule_phone_revision', {
            p_device: device, p_session: candidate.sessionId, p_revision: revision,
          });
          if (!recorded) throw new Error('The phone rule revision could not be saved.');
        }),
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
  const errorMessage = changeRule.error?.message;

  return <div className="v7-settings-body life-security">
    <Link to={back}>Connections and security</Link>
    <section className="life-security-panel" aria-labelledby="life-site-rule-title">
      <h2 id="life-site-rule-title">Site rules</h2>
      <div className="life-security-actions">
        <Button aria-pressed={pane === 'permanent'} onClick={() => setPane('permanent')}>Saved rules</Button>
        <Button aria-pressed={pane === 'session'} disabled={isPending} onClick={() => {
          setPane('session');
          if (!demo) void refetch();
        }}>Rules for this session</Button>
        <Button aria-pressed={showAccess} onClick={() => setPane('access')}>Site access</Button>
      </div>
      {!showAccess && <>
        {(isPending || checkingSession) && <Skeleton/>}
        {isError && <p role="alert">Could not load site rules. <Button onClick={() => void refetch()}>Retry</Button></p>}
        {data && !selected && !checkingSession && <p>No sites or groups are configured.</p>}
        {data && view === 'session' && sessionReady && !liveSession && <p>No browser session is active.</p>}
        {changeRule.isError && <p role="alert">{errorMessage === phoneDecisionUnavailable || errorMessage === phoneSessionUnavailable ? errorMessage :
          <>Could not save the rule. {retry ? <Button onClick={() => changeRule.mutate(retry)}>Retry save</Button> :
            'Review the current choice and try again.'}</>}</p>}
        {selected && data && (view === 'permanent' || (liveSession && !isError)) && <>
        <div className="life-security-filters"><label>Group or site
          <select value={selected.kind + ':' + selected.target} onChange={event => selectTarget(event.target.value)}>
            {(['group', 'site'] as const).map(kind => <optgroup key={kind} label={kind === 'group' ? 'Groups' : 'Sites'}>
              {data.targets.filter(row => row.kind === kind).map(row =>
                <option key={row.target} value={row.kind + ':' + row.target}>{row.label}</option>)}
            </optgroup>)}
          </select>
        </label></div>
        {selected.inheritedGroup && <p>Group · {selected.inheritedGroup}</p>}
        {!phoneAvailable && <p>{view === 'session' && phone.available() ? phoneSessionUnavailable : 'Change looser rules on your phone.'}</p>}
        <ul className="life-site-rule-list">
          {(Object.entries(ruleActions) as [RuleAction, string][]).map(([action, label]) => {
            const {row, scopedPrior} = ruleChoiceFor(selected, view, action);
            const prior = row?.decision ?? null;
            const rule = revision && {targetKind: selected.kind, target: selected.target, action, scope: view,
              revision, sessionId: liveSession ?? null} satisfies Omit<RuleChange, 'decision'>;
            const edit = scope && rule ? phoneEdits.get(phoneEditKey(scope, rule)) : undefined;
            const local = prior === null && edit?.acknowledged ? edit.change.decision : null;
            return <li key={action}>
              {fixedActions.has(action) ? <div className="life-site-rule-fixed">
                <Lock aria-hidden="true"/><strong>{label}</strong><span>Blocked</span>
              </div> : <fieldset disabled={!editable || changeRule.isPending}>
                <legend>{label}{prior === null && <small>{local ? 'On this phone' : 'Phone default'}</small>}
                  {row?.unsigned && <small>Unsigned on this device</small>}</legend>
                <div className="life-site-rule-choices">
                  {decisions.map(decision => {
                    const tooLoose = loosens(prior, decision) && (!phoneAvailable || !data.defaultsRevision);
                    return <label key={decision}>
                      <input type="radio" name={action} checked={decision === (local ?? prior)} disabled={tooLoose}
                        onChange={() => rule && changeRule.mutate({effectivePrior: prior, scopedPrior, change: {...rule, decision}})}/>
                      {decisionName[decision]}
                    </label>;
                  })}
                </div>
              </fieldset>}
            </li>;
          })}
        </ul>
        </>}
      </>}
    </section>
    {showAccess && <SiteAccess generation={generation} demo={demo}/>}
  </div>;
}
