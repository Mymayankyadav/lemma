import {ATLAS_DEFAULTS} from '../../../../supabase/functions/_shared/adaptive/policy';
import {useAgenda} from '../../../data/adaptive/agenda-api';
import {updateAtlasSettings, useAtlasModel, useRefreshAtlas} from '../../../data/adaptive/atlas-api';
import {isFlagOn} from '../../../flags';
import {useSnackbar} from '../../../ui/v8';
import {Diagnostics} from '../../adaptive/panels/Diagnostics';
import {SettingSlider, SettingsGroup, SettingStepper, SettingSwitch} from './SettingControls';
import {restoreChangedSettings, settingsValuesEqual, useSettingsAutoSave} from './useSettingsAutoSave';

export const atlasTuningRows = [
  ['threshold_p', 'mastery-threshold', 'Mastery threshold', 80, 95, 1],
  ['stretch_share', 'stretch-share', 'Stretch share', 0, 25, 1],
  ['card_quota_share', 'card-quota-share', 'Card quota share', 25, 100, 5],
  ['card_cap', 'card-share-of-a-block', 'Card share of a block', 5, 40, 2.5],
  ['card_weight', 'card-weight-in-exam-utility', 'Card weight in exam utility', 0, 100, 10],
] as const;

function AtlasTuning() {
  const atlas = useAtlasModel(), refresh = useRefreshAtlas();
  const tuning = useSettingsAutoSave({
    value: atlas.data?.settings ?? ATLAS_DEFAULTS, equal: settingsValuesEqual, restore: restoreChangedSettings,
    persist: async (next, previous) => {
      const changed = Object.entries(next).filter(([key, value]) => value !== previous[key as keyof typeof previous]);
      await updateAtlasSettings(Object.fromEntries(changed));
      await refresh();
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
  const decision = useAgenda().query.data?.decision, snackbar = useSnackbar();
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
    <Diagnostics />
    {isFlagOn('atlasV3') && <AtlasTuning />}
  </div>;
}
