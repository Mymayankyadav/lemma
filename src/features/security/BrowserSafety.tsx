import {ChevronRight, Lock} from 'lucide-react';
import {Link, useSearchParams} from 'react-router';
import {isFlagOn} from '../../flags';
import {Button, Skeleton, Switch} from '../../ui/v7/components';
import {Switch as V8Switch} from '../../ui/v8/Controls';
import {Skeleton as V8Skeleton} from '../../ui/v8/Feedback';
import {exactOrigin} from './origin';
import {browserSafetyActions, browserSafetyTarget, type BrowserSafetySetting, type RuleChange, type RuleDecision, type RuleSnapshot} from './rules/model';
import {browserRulesUpdate, phoneDecisionUnavailable} from './rules/phone';
import {ruleChoiceFor, useRulesPolicy} from './rules/policy';

export const browserFillSettings: {setting: BrowserSafetySetting; id: string; label: string; description: string}[] = [
  {setting: 'smsCodes', id: 'browser-sms-codes', label: 'Codes from SMS', description: 'Android asks before sharing each SMS. A code goes into the page that requested it, once.'},
  {setting: 'passwordFill', id: 'browser-password-fill', label: 'Password fill', description: 'Your password manager fills the password after you approve with your passkey.'},
];

export const passwordFillSitePrefix = 'browser-password-site-';

export function passwordFillSites(rules?: RuleSnapshot) {
  return (rules?.targets ?? []).flatMap(site => {
    if (site.kind !== 'site' || !exactOrigin(site.target)) return [];
    const {row, scopedPrior} = ruleChoiceFor(site, 'permanent', browserSafetyActions.passwordFill);
    const decision = row?.decision;
    return decision === 'blocked' || decision === 'passkey' ? [{site, decision, scopedPrior}] : [];
  });
}

const levels = [
  {label: 'Read and browse', description: 'Search, open pages and compare prices.', permission: 'Alone'},
  {label: 'Fill forms and add to cart', description: 'Claude can prepare changes you can undo.', permission: 'Alone'},
  {label: 'Sign in or submit a form', description: 'You confirm before Claude continues.', permission: 'Tap to OK'},
  {label: 'Order, send, delete or manage accounts', description: 'Your approval is bound to the exact step.', permission: 'Passkey'},
] as const;

export function BrowserSafety({generation, demo, back}: {generation: number; demo: boolean; back: string}) {
  const v8 = isFlagOn('v8Look');
  const SafetySwitch = v8 ? V8Switch : Switch;
  const {rules, changeRule, canLoosen, retry} = useRulesPolicy(generation, demo);
  const [params] = useSearchParams();
  const target = v8 ? params.get('setting') : null;
  const searchedSite = target?.startsWith(passwordFillSitePrefix) ? target : undefined;
  const settings = rules.data?.browserSafety;
  const revision = rules.data?.revision;
  const blocked = demo || !revision || rules.isError || changeRule.isPending;
  const sites = passwordFillSites(rules.data);

  function setFill(rule: Pick<RuleChange, 'targetKind' | 'target' | 'action'>, enabled: boolean,
    effectivePrior: RuleDecision, scopedPrior: RuleDecision | null = effectivePrior) {
    if (!revision) return;
    changeRule.mutate({effectivePrior, scopedPrior, change: {
      ...rule, decision: enabled ? 'passkey' : 'blocked', scope: 'permanent', revision, sessionId: null,
    }});
  }

  return <div className="v7-settings-body life-security">
    {!v8 && <Link to={back}>Connections and security</Link>}
    <section className="life-security-panel" aria-labelledby="life-browser-safety-title" data-setting-id={v8 ? 'browser-safety' : undefined}>
      <h2 id="life-browser-safety-title">Browser safety</h2>
      <h3>Filled by Lemma after your passkey</h3>
      {rules.isPending && (v8 ? <V8Skeleton label="Loading Browser safety…"/> : <Skeleton/>)}
      {rules.isError && <div role="alert"><p>Could not load Browser safety settings.</p><Button onClick={() => void rules.refetch()}>Retry</Button></div>}
      {rules.data && !settings && <p>Browser safety settings are unavailable.</p>}
      {settings && <>
        <ul className="life-browser-safety-rows">
          {browserFillSettings.map(({setting, id, label, description}) => <li key={setting} data-setting-id={v8 ? id : undefined}>
            <SafetySwitch label={label} checked={settings[setting]} disabled={blocked || !settings[setting] && !canLoosen}
              onChange={enabled => setFill({targetKind: 'group', target: browserSafetyTarget, action: browserSafetyActions[setting]},
                enabled, settings[setting] ? 'passkey' : 'blocked')}/>
            <p className="life-browser-safety-hint">{description}</p>
          </li>)}
        </ul>
        <p>Claude sees only the fill status.</p>
        <details className="life-browser-safety-sites" key={searchedSite} open={searchedSite ? true : undefined}
          data-setting-id={v8 ? 'browser-password-fill-sites' : undefined}>
          <summary>Password fill sites ({sites.length})</summary>
          {!settings.passwordFill && <p>Password fill is off for all sites.</p>}
          {sites.length ? <ul className="life-browser-safety-rows" aria-label="Password fill sites">
            {sites.map(({site, decision, scopedPrior}) => {
              const enabled = decision === 'passkey';
              const blockedByGroup = !enabled && scopedPrior !== 'blocked';
              return <li key={site.target} data-setting-id={v8 ? `${passwordFillSitePrefix}${site.target}` : undefined}>
                <SafetySwitch label={new URL(site.target).host} checked={enabled}
                  disabled={blocked || blockedByGroup || !enabled && !canLoosen}
                  onChange={requested => setFill({targetKind: 'site', target: site.target, action: browserSafetyActions.passwordFill},
                    requested, decision, scopedPrior)}/>
                {blockedByGroup && <p className="life-browser-safety-hint">Blocked by a site group.</p>}
              </li>;
            })}
          </ul> : <p>No sites are configured for password fill.</p>}
        </details>
        {!demo && <p>Use your passkey on your Android phone to turn a setting back on.</p>}
      </>}
      {changeRule.isError && <p role="alert">{[browserRulesUpdate, phoneDecisionUnavailable].includes(changeRule.error?.message) ? changeRule.error.message :
        <>Could not save the setting. {retry ? <Button onClick={() => changeRule.mutate(retry)}>Retry save</Button> :
          'Check its current state and try again.'}</>}</p>}
    </section>
    <section className="life-security-panel" aria-labelledby="life-browser-levels-title">
      <h2 id="life-browser-levels-title">What Claude may do alone</h2>
      <ul className="life-browser-safety-rows">
        {levels.map(({label, description, permission}) => <li className="life-browser-safety-level" key={label}>
          <div><strong>{label}</strong><p className="life-browser-safety-hint">{description}</p></div>
          <span>{permission}</span>
        </li>)}
        <li className="life-browser-safety-level">
          <div><strong>Pay in your UPI app</strong>
            <p className="life-browser-safety-hint">Claude pauses at checkout. Tap the site’s payment option, pay in your UPI app, then give the browser back.</p>
          </div>
          <span><Lock aria-hidden="true"/> Always</span>
        </li>
      </ul>
      <p>Only you can start and complete a payment. Enter your UPI PIN in your UPI app.</p>
    </section>
    <nav className="life-security-panel" aria-label="Browser activity">
      <Link className="life-security-link" to={back + '&view=audit'}>{v8 ? 'What Claude saw' : 'What it saw'}<ChevronRight aria-hidden="true"/></Link>
    </nav>
  </div>;
}
