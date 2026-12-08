import {useQueryClient} from '@tanstack/react-query';
import {useEffect, useId, useRef, useState} from 'react';
import {useUpdateSettings} from '../../../data/hooks';
import {getMode} from '../../../data/mode';
import type {Settings, UiPreferences} from '../../../data/types';
import {useSystemNight} from '../../../styles/appearance';
import {colourThemes, type ColourThemeId} from '../../../styles/colourThemes';
import {applyReduceEffects, REDUCE_EFFECTS_ATTR} from '../../../ui/v7/effects';
import {setHapticsEnabled} from '../../../ui/v7/haptics';
import {chooseMutedBackground} from '../../../ui/v7/paper';
import {Segmented, Switch, useSnackbar, useUndo} from '../../../ui/v8';
import {
  activeColourTheme, previewTextSize, refreshAppearancePreferences, textSizeRange, themeModeLabels,
  useAppearancePreferences, writeAppearancePreference, type StoredAppearance,
} from './appearancePreferences';
import {restoreChangedSettings, settingsValuesEqual, useSettingsAutoSave} from './useSettingsAutoSave';

const EFFECT_LABELS = {
  reduceEffects: 'Reduce effects and motion', haptics: 'Haptics', chime: 'Phase chime', sounds: 'Sounds',
} as const;
const effectKeys = Object.keys(EFFECT_LABELS) as Array<keyof typeof EFFECT_LABELS>;
const modeOptions = [
  {value: 'auto', label: themeModeLabels.auto}, {value: 'day', label: themeModeLabels.day}, {value: 'night', label: themeModeLabels.night},
] as const;

export function appearanceEffects(ui: UiPreferences | null | undefined, stored: StoredAppearance) {
  function value(key: keyof typeof EFFECT_LABELS, fallback = false) {
    if (getMode() === 'demo' && typeof stored[key] === 'boolean') return stored[key];
    return typeof ui?.[key] === 'boolean' ? ui[key] as boolean : fallback;
  }
  return {
    reduceEffects: value('reduceEffects', document.documentElement.hasAttribute(REDUCE_EFFECTS_ATTR)),
    haptics: value('haptics', true), chime: value('chime'), sounds: value('sounds'),
  };
}

function useEffects(settings: Settings, stored: StoredAppearance) {
  const update = useUpdateSettings(), cache = useQueryClient();
  return useSettingsAutoSave({
    value: appearanceEffects(settings.ui, stored), equal: settingsValuesEqual, restore: restoreChangedSettings,
    persist: async (next, previous) => {
      const changed = effectKeys.filter(key => next[key] !== previous[key]);
      if (getMode() === 'demo') {
        for (const key of changed) writeAppearancePreference(key, next[key]);
      } else {
        const current = cache.getQueryData<Settings>(['settings']) ?? settings;
        const patch = Object.fromEntries(changed.map(key => [key, next[key]]));
        await update.mutateAsync({ui: {...current.ui, ...patch}});
      }
      if (changed.includes('reduceEffects')) applyReduceEffects(next.reduceEffects);
      if (changed.includes('haptics')) setHapticsEnabled(next.haptics);
    },
  });
}

function Palette({mode, selected, onChange}: {mode: 'day' | 'night'; selected: ColourThemeId; onChange: (id: ColourThemeId) => void}) {
  const name = useId();
  const label = mode === 'day' ? 'Day colour theme' : 'Night colour theme';
  return <fieldset className="settings-theme-palette" data-setting-id={`${mode}-colour-theme`}>
    <legend>{label}</legend>
    <div className="settings-palette-grid">
      {colourThemes.filter(theme => theme.mode === mode).map(theme =>
        <label key={theme.id} className="v8-control settings-palette-option" data-setting-id={theme.id}>
          <input className="v8-control-input" type="radio" name={name} value={theme.id} checked={selected === theme.id}
            onChange={() => onChange(theme.id)} />
          <span className="settings-palette-swatches" aria-hidden="true">
            <i style={{backgroundColor: theme.preview.page}} /><i style={{backgroundColor: theme.preview.surface}} />
            <i style={{backgroundColor: theme.preview.accent}} />
          </span>
          <span className="settings-palette-name">{theme.name}</span>
        </label>,
      )}
    </div>
  </fieldset>;
}

function TextSize({value, onChange}: {value: number; onChange: (value: number) => void}) {
  const id = useId();
  const dragged = useRef(false);
  const [draft, setDraft] = useState<number | null>(null);
  const size = draft ?? value;
  useEffect(() => () => {if (dragged.current) refreshAppearancePreferences();}, []);

  function commit(next: number) {
    if (!dragged.current) return;
    dragged.current = false;
    setDraft(null);
    if (value !== next) onChange(next);
  }

  return <div className="settings-text-size" data-setting-id="text-size">
    <label htmlFor={id}>Text size <output aria-hidden="true">{size}%</output></label>
    <input id={id} aria-label="Text size" aria-valuetext={`${size}%`} type="range" {...textSizeRange} value={size}
      onPointerDown={() => {dragged.current = true;}}
      onLostPointerCapture={event => commit(event.currentTarget.valueAsNumber)}
      onPointerUp={event => commit(event.currentTarget.valueAsNumber)}
      onPointerCancel={event => commit(event.currentTarget.valueAsNumber)}
      onBlur={event => commit(event.currentTarget.valueAsNumber)}
      onChange={event => {
        const next = event.currentTarget.valueAsNumber;
        if (dragged.current) {setDraft(next); previewTextSize(next);}
        else onChange(next);
      }} />
  </div>;
}

export function Appearance({settings}: {settings: Settings}) {
  const {preferences, stored, muted} = useAppearancePreferences(getMode() === 'demo' ? undefined : settings.ui);
  const effects = useEffects(settings, stored);
  const undo = useUndo(), snackbar = useSnackbar();
  const systemNight = useSystemNight();
  const [preview, setPreview] = useState<'day' | 'night' | undefined>();
  const theme = preview === 'day' ? preferences.dayTheme : preview === 'night' ? preferences.nightTheme : activeColourTheme(preferences, systemNight);

  function change<K extends keyof typeof preferences>(key: K, value: (typeof preferences)[K]) {
    if (value === preferences[key]) return;
    const previous = stored[key];
    undo({message: 'Saved', apply: () => writeAppearancePreference(key, value),
      revert: () => writeAppearancePreference(key, previous), onError: () => {
        refreshAppearancePreferences();
        snackbar.show({message: 'Could not save the appearance preference.'});
      }});
  }

  function toggleMuted(next: boolean) {
    const set = (on: boolean) => {chooseMutedBackground(on); refreshAppearancePreferences();};
    undo({message: 'Saved', apply: () => set(next), revert: () => set(muted)});
  }

  return <div className="v7-settings-body settings-appearance">
    <div className="settings-appearance-card" data-setting-id="theme-mode">
      <h2>Theme mode</h2>
      <Segmented label="Theme mode" value={preferences.mode} options={modeOptions} onChange={next => {setPreview(undefined); change('mode', next);}} />
    </div>
    <section aria-label="Appearance preview" className="settings-appearance-preview" data-v8-theme={theme}
      data-settings-preview-night={colourThemes.some(candidate => candidate.id === theme && candidate.mode === 'night') || undefined}>
      <h2>Appearance preview</h2>
      <div className="settings-preview-card">
        <strong>Continue your next step</strong>
        <p>Pick up where you left off in your study path.</p>
      </div>
    </section>
    <div className="settings-appearance-card">
      <Palette mode="day" selected={preferences.dayTheme} onChange={id => {setPreview('day'); change('dayTheme', id);}} />
      <Palette mode="night" selected={preferences.nightTheme} onChange={id => {setPreview('night'); change('nightTheme', id);}} />
    </div>
    <div className="settings-appearance-card">
      <TextSize value={preferences.textSize} onChange={value => change('textSize', value)} />
      <div data-setting-id="reduce-motion"><Switch label={EFFECT_LABELS.reduceEffects} checked={effects.value.reduceEffects}
        onChange={reduceEffects => {void effects.save(current => ({...current, reduceEffects}));}} /></div>
      <div data-setting-id="high-contrast"><Switch label="High contrast" checked={preferences.highContrast} onChange={value => change('highContrast', value)} /></div>
      <div data-setting-id="muted-background"><Switch label="Muted background" checked={muted} onChange={toggleMuted} /></div>
    </div>
    <div className="settings-appearance-card">
      <h2>Sound and touch</h2>
      {(['haptics', 'chime', 'sounds'] as const).map(key => <div key={key} data-setting-id={key === 'chime' ? 'phase-chime' : key}>
        <Switch label={EFFECT_LABELS[key]} checked={effects.value[key]}
          onChange={value => {void effects.save(current => ({...current, [key]: value}));}} />
      </div>)}
    </div>
  </div>;
}
