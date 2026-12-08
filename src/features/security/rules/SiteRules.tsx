import {useState} from 'react';
import {Lock} from 'lucide-react';
import {Link} from 'react-router';
import {isFlagOn} from '../../../flags';
import {Button, Skeleton} from '../../../ui/v7/components';
import {Skeleton as V8Skeleton} from '../../../ui/v8/Feedback';
import {decisionsFor, decisionName, loosens, ruleActions, type RuleAction, type RuleChange} from './model';
import {browserRulesUpdate, phoneDecisionUnavailable, phoneSessionUnavailable} from './phone';
import {ruleChoiceFor, useRulesPolicy} from './policy';
import {SiteAccess} from './SiteAccess';

const legacyFixedActions: ReadonlySet<RuleAction> = new Set(['send', 'account.create', 'order']);

export function SiteRules({generation, demo, back}: {generation: number; demo: boolean; back: string}) {
  const v8 = isFlagOn('v8Look');
  const [pane, setPane] = useState<'permanent' | 'session' | 'access'>('permanent');
  const showAccess = pane === 'access';
  const view = pane === 'session' ? 'session' : 'permanent';
  const {rules, changeRule, retry, sessionReady, phoneAvailable, acknowledgedDecision} = useRulesPolicy(generation, demo, !showAccess);
  const {data, isPending, isError, fetchStatus, refetch} = rules;
  const [target, selectTarget] = useState('');
  const canUsePhone = phoneAvailable(view);
  const selected = data?.targets.find(row => row.kind + ':' + row.target === target) ?? data?.targets[0];
  const liveSession = view === 'session' ? data?.sessionId : null;
  const revision = view === 'session' ? data?.sessionRevision : data?.revision;
  const checkingSession = view === 'session' && fetchStatus !== 'idle';
  const editable = !demo && !isPending && !isError && !!revision && (view === 'permanent' || (!!liveSession && sessionReady));
  const browserSafetyAvailable = !!data?.browserSafety;
  const errorMessage = changeRule.error?.message;

  return <div className="v7-settings-body life-security">
    {!v8 && <Link to={back}>Connections and security</Link>}
    <section className="life-security-panel" aria-labelledby="life-site-rule-title" data-setting-id={v8 ? 'site-rules' : undefined}>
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
        {(isPending || checkingSession) && (v8 ? <V8Skeleton label="Loading site rules…"/> : <Skeleton/>)}
        {isError && <p role="alert">Could not load site rules. <Button onClick={() => void refetch()}>Retry</Button></p>}
        {data && !selected && !checkingSession && <p>No sites or groups are configured.</p>}
        {data && view === 'session' && sessionReady && !liveSession && <p>No browser session is active.</p>}
        {changeRule.isError && <p role="alert">{errorMessage === phoneDecisionUnavailable || errorMessage === phoneSessionUnavailable || errorMessage === browserRulesUpdate ? errorMessage :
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
          {!canUsePhone && <p>{view === 'session' && phoneAvailable() ? phoneSessionUnavailable : 'Change looser rules on your phone.'}</p>}
          <ul className="life-site-rule-list">
            {(Object.entries(ruleActions) as [RuleAction, string][]).map(([action, label]) => {
              const {row, scopedPrior} = ruleChoiceFor(selected, view, action);
              const prior = row?.decision ?? null;
              const rule = revision && {targetKind: selected.kind, target: selected.target, action, scope: view,
                revision, sessionId: liveSession ?? null} satisfies Omit<RuleChange, 'decision'>;
              const local = prior === null && rule ? acknowledgedDecision(rule) : null;
              const choices = decisionsFor(action);
              const needsV2 = choices.includes('passkey');
              if (needsV2 && !browserSafetyAvailable && !legacyFixedActions.has(action)) return null;
              const fixed = choices.length === 0 || (needsV2 && !browserSafetyAvailable);
              return <li key={action}>
                {fixed ? <div className="life-site-rule-fixed">
                  <Lock aria-hidden="true"/><strong>{label}</strong><span>{action === 'payment' && browserSafetyAvailable ? 'In your UPI app' : 'Blocked'}</span>
                </div> : <fieldset disabled={!editable || changeRule.isPending}>
                  <legend>{label}{prior === null && <small>{local ? 'On this phone' : 'Phone default'}</small>}
                    {row?.unsigned && <small>Unsigned on this device</small>}</legend>
                  <div className="life-site-rule-choices">
                    {choices.map(decision => {
                      const tooLoose = loosens(prior, decision) && (!canUsePhone || !data.defaultsRevision);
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
