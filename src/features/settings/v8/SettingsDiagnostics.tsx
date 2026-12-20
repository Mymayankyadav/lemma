import {Link, useLocation} from 'react-router';
import {reliabilityBins} from '../../../../supabase/functions/_shared/adaptive/diagnostics';
import {ATLAS_DEFAULTS, type AtlasSettings} from '../../../../supabase/functions/_shared/adaptive/policy';
import {useAgenda} from '../../../data/adaptive/agenda-api';
import {useAtlasModel, useRefreshAtlas} from '../../../data/adaptive/atlas-api';
import {isFlagOn} from '../../../flags';
import {formatDateTime} from '../../../lib/format';
import {ProficiencyValue} from '../../../ui/v7/AtlasValues';
import {Disclosure} from '../../../ui/v7/Disclosure';
import {useSnackbar} from '../../../ui/v8';
import {StudyModelDetailsContent} from '../../adaptive/panels/LearningDetails';
import {writeAtlasSettings} from './atlasSettingsWrites';
import {SettingSlider, SettingsGroup, SettingStepper, SettingSwitch} from './SettingControls';
import {useSettingsOwnerMutation} from './settingsOwnerWrite';
import {restoreChangedSettings, settingsValuesEqual, useSettingsAutoSave} from './useSettingsAutoSave';

export const atlasTuningRows = [
  ['threshold_p', 'mastery-threshold', 'Mastery threshold', 80, 95, 1],
  ['stretch_share', 'stretch-share', 'Stretch share', 0, 25, 1],
  ['card_quota_share', 'card-quota-share', 'Card quota share', 25, 100, 5],
  ['card_cap', 'card-share-of-a-block', 'Card share of a block', 5, 40, 2.5],
  ['card_weight', 'card-weight-in-exam-utility', 'Card weight in exam utility', 0, 100, 10],
] as const;

function AtlasTuning({settings}: {settings: AtlasSettings}) {
  const refresh = useRefreshAtlas();
  const mutation = useSettingsOwnerMutation(writeAtlasSettings, refresh);
  const tuning = useSettingsAutoSave({
    value: settings, equal: settingsValuesEqual, restore: restoreChangedSettings,
    persist: async (next, previous) => {
      const changed = Object.entries(next).filter(([key, value]) => value !== previous[key as keyof typeof previous]);
      await mutation.mutateAsync(Object.fromEntries(changed));
    },
  });
  return <SettingsGroup title="Atlas tuning" id="atlas-tuning">
    {atlasTuningRows.map(([key, id, label, min, max, step]) => <SettingSlider key={id} id={id} label={label} min={min} max={max} step={step}
      value={Math.round(tuning.value[key] * 1000) / 10} format={value => `${value}%`} onChange={value => {void tuning.save(current => ({...current, [key]: value / 100}));}} />)}
    <SettingStepper id="plan-first-minimum-minutes" label="Plan-first minimum minutes" min={0} max={120}
      value={tuning.value.plan_first_min} onChange={plan_first_min => {void tuning.save(current => ({...current, plan_first_min}));}} />
    <SettingSwitch id="ask-confidence-before-problems" label="Ask confidence before problems" checked={tuning.value.ask_confidence}
      onChange={ask_confidence => {void tuning.save(current => ({...current, ask_confidence}));}} />
  </SettingsGroup>;
}

export function SettingsDiagnostics() {
  const location = useLocation();
  const showDiagnosticKey = new URLSearchParams(location.search).get('setting') === 'diagnostic-key';
  const agenda = useAgenda().query.data;
  const decision = agenda?.decision;
  const atlas = useAtlasModel().data;
  const atlasEnabled = isFlagOn('atlasV3');
  const trackRecord = reliabilityBins((atlas?.model.trace ?? []).filter(row => row.stream === 'attempt'));
  const snackbar = useSnackbar();
  async function copy() {
    if (!decision) return;
    try {
      await navigator.clipboard.writeText(`Algorithm ${decision.requested}\nPolicy version ${decision.policyVersion}\nChecked ${decision.asOf}\nReason ${decision.reason}`);
      snackbar.show({message: 'Diagnostics copied'});
    } catch {snackbar.show({message: 'Could not copy diagnostics.'});}
  }
  return <div className="v7-settings-body settings-diagnostics" data-setting-id="diagnostics">
    <button type="button" className="v8-control v8-action-button settings-outlined" data-setting-id="copy-diagnostics"
      disabled={!decision} onClick={() => {void copy();}}>Copy diagnostics</button>
    <div className="v7-settings-body" data-v7-diagnostics="">
      <Disclosure label="Scheduling decision" defaultOpen>
        {decision ? <dl>
          <dt>Algorithm</dt><dd>{decision.requested}</dd>
          <dt>Policy version</dt><dd>{decision.policyVersion}</dd>
          <dt>Checked</dt><dd>{formatDateTime(decision.asOf, {clock24h: true})}</dd>
          <dt>Reason</dt><dd>{decision.reason}</dd>
          {agenda.baselineLabel && <><dt>Native alternative</dt><dd>{agenda.baselineLabel}</dd></>}
          {agenda.practice?.status === 'available' && <><dt>Practice estimate</dt>
            <dd>{Math.round((agenda.practice.forecast?.probability ?? agenda.practice.native) * 100)}%</dd></>}
        </dl> : <p>No decision yet.</p>}
      </Disclosure>
      <Disclosure label="Schedule details" mountWhenOpen><StudyModelDetailsContent /></Disclosure>
      {atlasEnabled && <>
        <Disclosure label="Knowledge by area">
          <div className="v7-atlas-scroll"><table><thead><tr><th>Area</th>
            {['Knowledge', 'Select', 'Execute', 'Transfer'].map(label => <th key={label}>{label}</th>)}
          </tr></thead><tbody>{atlas?.model.facts.concepts.filter(concept => concept.level === 'system').map(concept => <tr key={concept.id}>
            <th scope="row"><Link to={'/atlas?id=' + encodeURIComponent(concept.id)}>{concept.name}</Link></th>
            {['understand', 'select', 'execute', 'transfer'].map(facet => {
              const value = atlas.facets[concept.id]?.find(item => item.facet === facet);
              return <td key={facet}>{value ? <ProficiencyValue value={value} /> : <span>None yet</span>}</td>;
            })}
          </tr>)}</tbody></table></div>
        </Disclosure>
        <Disclosure key={showDiagnosticKey ? location.key : 'model-health'} label="Model health" defaultOpen={showDiagnosticKey}>
          {atlas?.health.length ? <ul>{atlas.health.map(item => <li key={item.stream}>
            <strong>{item.stream}</strong> · {item.n} observations · {item.status}
            {item.n >= 50 && <>
              <p>{Object.entries(item.tests).filter(([, value]) => value !== null)
                .map(([key, value]) => key + ' ' + (value ? 'pass' : 'fail')).join(' · ')}</p>
              <p>Log loss {item.loss.toFixed(3)} · PFA {item.pfa.toFixed(3)} · Baseline {item.baseline.toFixed(3)} · Slope {item.b.toFixed(2)}</p>
            </>}
            {item.actions.map(action => <p key={action}>{action}</p>)}
          </li>)}</ul> : <p>No observations yet.</p>}
          <h3 className="v7-eyebrow">Track record</h3>
          {trackRecord.length > 0 && <figure aria-label="Calibration: predicted against observed">
            <svg viewBox="0 0 160 160" role="img" aria-label="Predicted probability against observed rate; the diagonal is perfect calibration" width="100%" style={{maxWidth: '20rem'}}>
              <line x1="8" y1="152" x2="152" y2="8" stroke="currentColor" strokeDasharray="3 3" opacity=".5" vectorEffect="non-scaling-stroke" />
              {trackRecord.map(row => <circle key={row.lo} cx={8 + row.predicted * 144} cy={152 - row.observed * 144} r={2 + Math.min(4, Math.sqrt(row.n) / 2)} fill="currentColor" />)}
            </svg>
            <figcaption className="v7-meta">On the dashed line, a prediction of 70% comes true 70% of the time.</figcaption>
          </figure>}
          {trackRecord.length ? <ul aria-label="Predicted and observed success rates">
            {trackRecord.map(row => <li key={row.lo}>{Math.round(row.predicted * 100)}% predicted · {Math.round(row.observed * 100)}% observed · {row.n} attempts</li>)}
          </ul> : <p>Insufficient data to compare predictions with outcomes.</p>}
          <Disclosure label="Diagnostic key"><dl>{Object.entries({
            D1: 'Performance against the baseline', D2: 'Calibration of predicted outcomes', D3: 'Unexplained patterns by study condition',
            D4: 'Distribution of prediction errors', D5: 'Coverage of duration intervals',
          }).map(([key, label]) => <div key={key}><dt>{key}</dt><dd>{label}</dd></div>)}</dl></Disclosure>
        </Disclosure>
      </>}
    </div>
    {atlasEnabled && <AtlasTuning settings={atlas?.settings ?? ATLAS_DEFAULTS} />}
  </div>;
}
