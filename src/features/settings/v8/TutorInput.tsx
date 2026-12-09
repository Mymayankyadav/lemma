import {useState} from 'react';
import {isFlagOn} from '../../../flags';
import {Segmented, Sheet, useSnackbar, useUndo} from '../../../ui/v8';
import {setTutorAutomatic, setTutorRecognition, useTutorInputPreferences} from '../../tutor/input/inputPreferences';
import {AndroidModelSettings} from '../../tutor/writingAid/AndroidModelSettings';
import {readWritingAidWeek} from '../../tutor/writingAid/adaptation';
import {resetWritingAidPersonalization, setWritingAidPersonalization, useWritingAidPersonalization} from '../../tutor/writingAid/personalization';
import type {WritingAidMode, WritingAidSurface} from '../../tutor/writingAid/policy';
import {setFasterWritingAid, setWritingAidMode, setWritingAidSurface, useWritingAidPreferences} from '../../tutor/writingAid/preferences';
import {SettingsGroup, SettingSwitch} from './SettingControls';
import {restoreChangedSettings, settingsValuesEqual, useSettingsAutoSave} from './useSettingsAutoSave';

export const writingAidModeOptions = [
  {value: 'balanced', label: 'Balanced'}, {value: 'fast', label: 'Faster typing'},
  {value: 'strict', label: 'Strict'}, {value: 'off', label: 'Off'},
] as const;

export const writingAidSurfaces = [
  ['words', 'Keyboard word suggestions'], ['replace', 'Notation replacements'],
  ['correction', 'Spelling corrections'], ['ghost', 'Faded continuations'],
] as const;

export function writingAidSurfaceAvailable({available, mode}: {available: boolean; mode: WritingAidMode}, surface: WritingAidSurface) {
  return available && mode !== 'off' && (mode !== 'strict' || surface !== 'ghost');
}

export function MathInput() {
  const preferences = useTutorInputPreferences();
  const {value, save} = useSettingsAutoSave({
    value: preferences, equal: settingsValuesEqual, restore: restoreChangedSettings,
    persist: (next, previous) => {
      const saved = next.recognition !== previous.recognition
        ? setTutorRecognition(next.recognition) : setTutorAutomatic(next.automatic);
      if (!saved) throw new Error('Could not save the math input preference.');
    },
  });
  return <SettingsGroup title="Math input" id="math-input" note="Draw one symbol, then tap a match to insert it.">
    <SettingSwitch id="draw-symbols" label="Draw single symbols" checked={value.recognition}
      onChange={recognition => {void save(current => ({...current, recognition}));}} />
    <SettingSwitch id="automatic-insertion" label="Automatic insertion when qualified" checked={value.automatic} disabled={!value.recognition}
      onChange={automatic => {void save(current => ({...current, automatic}));}} />
  </SettingsGroup>;
}

export function WritingAid() {
  const preferences = useWritingAidPreferences();
  const {scopeKey, available, mode, surfaces, fasterTyping} = preferences;
  const personalization = useWritingAidPersonalization();
  const full = isFlagOn('writingAidSettings'), expanded = fasterTyping || isFlagOn('typeaheadV2');
  const weekly = expanded && personalization.enabled ? readWritingAidWeek(personalization.model.adaptation) : undefined;
  const [resetting, setResetting] = useState(false);
  const snackbar = useSnackbar(), undo = useUndo();

  function change<T>(previous: T, next: T, write: (value: T) => boolean) {
    if (Object.is(previous, next)) return;
    function persist(value: T) {if (!write(value)) throw new Error('The writing aid preference could not be saved.');}
    undo({message: 'Saved', apply: () => persist(next), revert: () => persist(previous)});
  }

  function forget() {
    if (!resetWritingAidPersonalization(scopeKey)) {
      setResetting(false);
      snackbar.show({message: 'Could not clear learned preferences.'});
      return;
    }
    setResetting(false);
    snackbar.show({message: 'Learned writing preferences cleared.'});
  }

  return <SettingsGroup title="Writing aid" id="writing-aid">
    <SettingSwitch id="faster-typing" label="Try faster typing" checked={fasterTyping} disabled={!available}
      onChange={next => change(fasterTyping, next, value => setFasterWritingAid(value, scopeKey))} />
    <div className="writing-aid-settings" data-setting-id="suggestion-model" data-setting-fallback="faster-typing">
      <AndroidModelSettings canInstall={expanded} />
    </div>
    {full && <>
      <div className="settings-writing-mode" data-setting-id="suggestion-mode">
        <span>Suggestion mode</span>
        <Segmented label="Suggestion mode" value={mode} options={writingAidModeOptions.map(option => ({...option, disabled: !available}))}
          onChange={next => change(mode, next, value => setWritingAidMode(value, scopeKey))} />
      </div>
      {writingAidSurfaces.map(([surface, label]) => {
        const usable = writingAidSurfaceAvailable(preferences, surface);
        return <SettingSwitch key={surface} id={`writing-aid-${surface}`} label={label} checked={usable && surfaces[surface]} disabled={!usable}
          onChange={next => change(surfaces[surface], next, value => setWritingAidSurface(surface, value, scopeKey))} />;
      })}
    </>}
    {(full || fasterTyping) && <>
      <SettingSwitch id="personalize-suggestions" label="Personalize suggestions" checked={personalization.enabled} disabled={!available}
        onChange={next => change(personalization.enabled, next, value => setWritingAidPersonalization(value, scopeKey))} />
      <button type="button" className="v8-control v8-action-button settings-outlined" data-setting-id="forget-writing-preferences"
        disabled={!available} onClick={() => setResetting(true)}>Forget learned writing preferences</button>
      {weekly && <details className="settings-writing-week" data-setting-id="writing-aid-week"><summary>This week on this device</summary>
        <p>{weekly.accepts} accepted of {weekly.impressions} suggestions. {weekly.retained} kept for at least three seconds.
          {' '}{weekly.undos} undone. {weekly.keysSaved} estimated keystrokes saved.</p>
      </details>}
      <Sheet open={resetting} title="Forget learned writing preferences" onClose={() => setResetting(false)}
        primary={{label: 'Forget preferences', onClick: forget}}>
        <p>Lemma will clear the writing suggestions it learned on this device.</p>
      </Sheet>
    </>}
  </SettingsGroup>;
}
