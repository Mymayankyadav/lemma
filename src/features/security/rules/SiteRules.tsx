import {useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Lock} from 'lucide-react';
import {Link} from 'react-router';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {liveClient} from '../../../data/live/client';
import {Button, Skeleton} from '../../../ui/v7/components';
import {securityRpc} from '../data';
import {decisions, decisionName, fixedActions, loosens, ruleActions,
  type RuleAction, type RuleChange, type RuleChoice, type RuleDecision, type RuleSnapshot} from './model';
import {phoneRules} from './phone';

const example: RuleSnapshot = {revision: '', defaultsRevision: null, sessionId: null, sessionRevision: null, targets: []};

export function SiteRules({generation, demo, back}: {generation: number; demo: boolean; back: string}) {
  const cache = useQueryClient();
  const queryKey = ['life-site-rules', generation, demo] as const;
  const {data, isPending, isError, refetch} = useQuery({
    queryKey,
    queryFn: ({signal}) => demo ? example : securityRpc<RuleSnapshot>('life_site_rules_snapshot', {}, signal),
  });
  const [target, selectTarget] = useState('');
  const [view, setView] = useState<'permanent' | 'session'>('permanent');
  const phone = phoneRules();
  const selected = data?.targets.find(row => row.kind + ':' + row.target === target) ?? data?.targets[0];
  const liveSession = view === 'session' ? data?.sessionId : null;
  const revision = view === 'session' ? data?.sessionRevision : data?.revision;
  const editable = !demo && !isPending && !!revision && (view === 'permanent' || !!liveSession);
  const changeRule = useMutation({
    async mutationFn({change, prior}: {change: RuleChange; prior: RuleDecision}) {
      const owner = authOwner();
      if (generation !== authGeneration() || !owner) throw new Error('The signed-in account changed.');
      if (!loosens(prior, change.decision)) {
        const result = await securityRpc<{applied: boolean}>('life_site_rule_tighten', {p_change: change});
        if (!result.applied) throw new Error('This rule changed. Check its current decision.');
        return result;
      }
      const proof = await phone.authorize(change);
      if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
      const {data: receipt, error} = await liveClient().functions.invoke('mcp/life/rules', {
        body: {expectedOwner: owner, change, proof},
      });
      if (error || receipt?.applied !== true) throw new Error('The rule change could not be verified.');
      return receipt;
    },
    async onSettled() { await cache.invalidateQueries({queryKey}); },
  });

  return <div className="v7-settings-body life-security">
    <Link to={back}>Connections and security</Link>
    <section className="life-security-panel" aria-labelledby="life-site-rule-title">
      <h2 id="life-site-rule-title">Site rules</h2>
      <div className="life-security-actions">
        <Button aria-pressed={view === 'permanent'} onClick={() => setView('permanent')}>Saved rules</Button>
        <Button aria-pressed={view === 'session'} onClick={() => setView('session')}>Rules for this session</Button>
      </div>
      {isPending && <Skeleton/>}
      {isError && <p role="alert">Could not load site rules. <Button onClick={() => void refetch()}>Retry</Button></p>}
      {data && !selected && <p>No sites or groups are configured.</p>}
      {data && view === 'session' && !liveSession && <p>No browser session is active.</p>}
      {selected && data && (view === 'permanent' || liveSession) && <>
        <div className="life-security-filters"><label>Group or site
          <select value={selected.kind + ':' + selected.target} onChange={event => selectTarget(event.target.value)}>
            {(['group', 'site'] as const).map(kind => <optgroup key={kind} label={kind === 'group' ? 'Groups' : 'Sites'}>
              {data.targets.filter(row => row.kind === kind).map(row =>
                <option key={row.target} value={row.kind + ':' + row.target}>{row.label}</option>)}
            </optgroup>)}
          </select>
        </label></div>
        {selected.inheritedGroup && <p>Group · {selected.inheritedGroup}</p>}
        {!phone.available() && <p>Change looser rules on your phone.</p>}
        {changeRule.isError && <p role="alert">Could not save the rule. Review the current choice and try again.</p>}
        <ul className="life-site-rule-list">
          {(Object.entries(ruleActions) as [RuleAction, string][]).map(([action, label]) => {
            const row: RuleChoice | undefined = selected[view].find(choice => choice.action === action) ??
              selected.permanent.find(choice => choice.action === action);
            const prior = row?.decision ?? 'blocked';
            return <li key={action}>
              {fixedActions.has(action) ? <div className="life-site-rule-fixed">
                <Lock aria-hidden="true"/><strong>{label}</strong><span>Blocked</span>
              </div> : <fieldset disabled={!editable || changeRule.isPending}>
                <legend>{label}{row?.unsigned && <small>Unsigned on this device</small>}</legend>
                <div className="life-site-rule-choices">
                  {decisions.map(decision => {
                    const tooLoose = loosens(prior, decision) && (!phone.available() || !data.defaultsRevision);
                    return <label key={decision}>
                      <input type="radio" name={action} checked={decision === prior} disabled={tooLoose}
                        onChange={() => revision && changeRule.mutate({prior, change: {
                          targetKind: selected.kind, target: selected.target, action, scope: view,
                          decision, revision, sessionId: liveSession ?? null,
                        }})}/>
                      {decisionName[decision]}
                    </label>;
                  })}
                </div>
              </fieldset>}
            </li>;
          })}
        </ul>
      </>}
    </section>
  </div>;
}
