import {useState} from 'react';
import {Lock} from 'lucide-react';
import {Link} from 'react-router';
import {Button, Skeleton} from '../../../ui/v7/components';
import {decisionsFor, decisionName, fixedActions, loosens, ruleActions, type RuleAction, type RuleChoice} from './model';
import {phoneDecisionUnavailable} from './phone';
import {useRulesPolicy} from './policy';

export function SiteRules({generation, demo, back}: {generation: number; demo: boolean; back: string}) {
  const {rules, changeRule, canLoosen, retry} = useRulesPolicy(generation, demo);
  const {data, isPending, isError, refetch} = rules;
  const [target, selectTarget] = useState('');
  const [view, setView] = useState<'permanent' | 'session'>('permanent');
  const selected = data?.targets.find(row => row.kind + ':' + row.target === target) ?? data?.targets[0];
  const liveSession = view === 'session' ? data?.sessionId : null;
  const revision = view === 'session' ? data?.sessionRevision : data?.revision;
  const editable = !demo && !isPending && !isError && !!revision && (view === 'permanent' || !!liveSession);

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
        {!canLoosen && <p>Change looser rules on your phone.</p>}
        {changeRule.isError && <p role="alert">{changeRule.error?.message === phoneDecisionUnavailable ? phoneDecisionUnavailable :
          <>Could not save the rule. {retry ? <Button onClick={() => changeRule.mutate(retry)}>Retry save</Button> :
            'Review the current choice and try again.'}</>}</p>}
        <ul className="life-site-rule-list">
          {(Object.entries(ruleActions) as [RuleAction, string][]).map(([action, label]) => {
            const saved = selected.permanent.find(choice => choice.action === action);
            const row: RuleChoice | undefined = selected[view].find(choice => choice.action === action) ?? saved;
            const choices = decisionsFor(action);
            const supported = !choices.includes('passkey') || !!row && (row.decision === null || choices.includes(row.decision));
            const prior = supported ? row?.decision ?? null : 'blocked';
            return <li key={action}>
              {fixedActions.has(action) ? <div className="life-site-rule-fixed">
                <Lock aria-hidden="true"/><strong>{label}</strong><span>{action === 'payment' ? 'In your UPI app' : 'Blocked'}</span>
              </div> : <fieldset disabled={!editable || !supported || changeRule.isPending}>
                <legend>{label}{prior === null && <small>Phone default</small>}{row?.unsigned && <small>Unsigned on this device</small>}</legend>
                <div className="life-site-rule-choices">
                  {choices.map(decision => {
                    const restrictedBySaved = view === 'session' && saved?.decision === 'blocked' && decision === 'passkey';
                    const tooLoose = restrictedBySaved || loosens(prior, decision) && !canLoosen;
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
