import {useEffect, useId, useRef, useState} from 'react';
import {getMode} from '../../../data/mode';
import type {Settings, UiPreferences} from '../../../data/types';
import {useSystemNight} from '../../../styles/appearance';
import {colourThemes, type ColourThemeId} from '../../../styles/colourThemes';
import {applyReduceEffects, REDUCE_EFFECTS_ATTR} from '../../../ui/v7/effects';
import {setHapticsEnabled} from '../../../ui/v7/haptics';
import {chooseMutedBackground} from '../../../ui/v7/paper';
import {Banner, Segmented, Switch, useSnackbar, useUndo} from '../../../ui/v8';
import {
  activeColourTheme, previewTextSize, refreshAppearancePreferences, textSizeRange, themeModeLabels,
  useAppearancePreferences, writeAppearancePreference, type StoredAppearance,
} from './appearancePreferences';
import {restoreChangedSettings, settingsValuesEqual, useSettingsAutoSave} from './useSettingsAutoSave';
import {useSettingsUiEditor} from './settingsUi';
import {chooseShowArtwork, useShowArtwork} from '../../../ui/v12/Artwork';
import {v12On} from '../../../ui/v12/flag';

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
    reduceEffects: value('reduceEffects', getMode() === 'demo' && document.documentElement.hasAttribute(REDUCE_EFFECTS_ATTR)),
    haptics: value('haptics', true), chime: value('chime'), sounds: value('sounds'),
  };
}

function useDemoEffects(settings: Settings, stored: StoredAppearance) {
  return useSettingsAutoSave({
    value: appearanceEffects(settings.ui, stored), equal: settingsValuesEqual, restore: restoreChangedSettings,
    persist: (next, previous) => {
      for (const key of effectKeys) if (next[key] !== previous[key]) writeAppearancePreference(key, next[key]);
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
  const demo = getMode() === 'demo';
  const account = useSettingsUiEditor();
  const {preferences, stored, muted} = useAppearancePreferences(demo ? undefined : account.ui);
  const v12 = v12On(), showArtwork = useShowArtwork();
  const example = useDemoEffects(settings, stored);
  const effects = demo ? example.value : appearanceEffects(account.ui, stored);
  const effectsReady = demo || (!account.isPending && !account.isError);
  const undo = useUndo(), snackbar = useSnackbar();
  const systemNight = useSystemNight();
  const [preview, setPreview] = useState<'day' | 'night' | undefined>();
  const theme = preview === 'day' ? preferences.dayTheme : preview === 'night' ? preferences.nightTheme : activeColourTheme(preferences, systemNight);

  useEffect(() => {
    if (effectsReady) {
      applyReduceEffects(effects.reduceEffects);
      setHapticsEnabled(effects.haptics);
    }
  }, [effectsReady, effects.reduceEffects, effects.haptics]);

  function changeEffect(key: keyof typeof EFFECT_LABELS, value: boolean) {
    if (!effectsReady) return;
    if (demo) void example.save(current => ({...current, [key]: value}));
    else void account.save(current => ({...current, [key]: value}));
  }

  function change<K extends keyof typeof preferences>(key: K, value: (typeof preferences)[K]) {
    if (value === preferences[key]) return;
    const previous = stored[key];
    undo({message: 'Saved', apply: () => writeAppearancePreference(key, value),
      revert: () => writeAppearancePreference(key, previous), onError: () => {
        refreshAppearancePreferences();
        snackbar.show({message: 'Could not save the appearance preference.'});
      }});
  }

  function toggleArtwork(next: boolean) {
    undo({message: 'Saved', apply: () => chooseShowArtwork(next), revert: () => chooseShowArtwork(showArtwork)});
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
    <section aria-label="Theme colours" className="settings-appearance-preview" data-v8-theme={theme}
      data-settings-preview-night={colourThemes.some(candidate => candidate.id === theme && candidate.mode === 'night') || undefined}>
      <h2>Theme colours</h2>
      <div className="settings-preview-card">
        <strong>{colourThemes.find(candidate => candidate.id === theme)?.name}</strong>
      </div>
    </section>
    <div className="settings-appearance-card">
      <Palette mode="day" selected={preferences.dayTheme} onChange={id => {setPreview('day'); change('dayTheme', id);}} />
      <Palette mode="night" selected={preferences.nightTheme} onChange={id => {setPreview('night'); change('nightTheme', id);}} />
    </div>
    <div className="settings-appearance-card">
      <TextSize value={preferences.textSize} onChange={value => change('textSize', value)} />
      <div data-setting-id="reduce-motion"><Switch label={EFFECT_LABELS.reduceEffects} checked={effects.reduceEffects} disabled={!effectsReady}
        onChange={value => changeEffect('reduceEffects', value)} /></div>
      <div data-setting-id="high-contrast"><Switch label="High contrast" checked={preferences.highContrast} onChange={value => change('highContrast', value)} /></div>
      {!v12 && <div data-setting-id="muted-background"><Switch label="Muted background" checked={muted} onChange={toggleMuted} /></div>}
    </div>
    {/* V12 (spec section 10): the grounds are gone; scenes stay only where they mean something, and can be turned off. */}
    {v12 && <div className="settings-appearance-card" data-setting-id="show-artwork">
      <h2>Grounds</h2>
      <Switch label="Show artwork" checked={showArtwork} onChange={toggleArtwork} />
      <p className="v7-meta">Empty states, first use, free days and milestones only.</p>
    </div>}
    <div className="settings-appearance-card">
      <h2>Sound and touch</h2>
      {!demo && account.isError && <Banner kind="error" title="Could not load appearance preferences" onRetry={() => void account.refetch()}/>}
      {(['haptics', 'chime', 'sounds'] as const).map(key => <div key={key} data-setting-id={key === 'chime' ? 'phase-chime' : key}>
        <Switch label={EFFECT_LABELS[key]} checked={effects[key]} disabled={!effectsReady}
          onChange={value => changeEffect(key, value)} />
      </div>)}
    </div>
  </div>;
}
