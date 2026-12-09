import {useSyncExternalStore} from 'react';
import {syncThemeColour} from '../../../app/shellRoot';
import {SURFACE_BETA_CHANGED} from '../../../app/surfaceBetaPreference';
import type {UiPreferences} from '../../../data/types';
import {isFlagOn} from '../../../flags';
import {readAppearance, resolveColourTheme, resolveTheme, type Appearance, type AppearanceMode} from '../../../styles/appearance';
import {colourThemes, type ColourThemeId} from '../../../styles/colourThemes';
import {readMutedBackground} from '../../../ui/v7/paper';
import './appearance.css';

export const SETTINGS_APPEARANCE_KEY = 'lemma.v8.appearance';
const APPEARANCE_CHANGE = 'lemma:settings-appearance';
const TEXT_SIZE_PROPERTY = '--settings-text-size';
export const textSizeRange = {min: 85, max: 200, step: 5} as const;
export const themeModeLabels = {auto: 'System', day: 'Day', night: 'Night'} as const;

interface VisualPreferences {
  mode: AppearanceMode;
  dayTheme: ColourThemeId;
  nightTheme: ColourThemeId;
  textSize: number;
  highContrast: boolean;
}

type Effect = 'reduceEffects' | 'haptics' | 'chime' | 'sounds';
export type StoredAppearance = Partial<VisualPreferences & Record<Effect, boolean>>;

export function colourThemeName(theme: ColourThemeId) {
  return colourThemes.find(candidate => candidate.id === theme)?.name ?? theme;
}

function isMode(value: unknown): value is AppearanceMode {
  return value === 'auto' || value === 'day' || value === 'night';
}

function themeFor(value: unknown, mode: 'day' | 'night') {
  return colourThemes.find(theme => theme.mode === mode && theme.id === value)?.id;
}

function validTextSize(value: unknown): value is number {
  const {min, max, step} = textSizeRange;
  return typeof value === 'number' && min <= value && value <= max && (value - min) % step === 0;
}

function readSaved(): string {
  try {return localStorage.getItem(SETTINGS_APPEARANCE_KEY) ?? '{}';}
  catch {return '{}';}
}

export function resolveAppearancePreferences(stored: StoredAppearance, legacy: Appearance, ui?: UiPreferences | null): VisualPreferences {
  const family = colourThemes.some(theme => theme.family === ui?.family) ? ui?.family : legacy.family;
  return {
    mode: isMode(stored.mode) ? stored.mode : isMode(ui?.mode) ? ui.mode : legacy.mode,
    dayTheme: themeFor(stored.dayTheme, 'day') ?? resolveColourTheme({mode: 'day', family}),
    nightTheme: themeFor(stored.nightTheme, 'night') ?? resolveColourTheme({mode: 'night', family}),
    textSize: validTextSize(stored.textSize) ? stored.textSize : 100,
    highContrast: stored.highContrast === true,
  };
}

function decode(raw: string): StoredAppearance {
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as StoredAppearance;
  } catch { /* Invalid device preferences fall back to the existing appearance. */ }
  return {};
}

export function activeColourTheme(preferences: VisualPreferences, systemNight: boolean) {
  return preferences.mode === 'night' || (preferences.mode === 'auto' && systemNight)
    ? preferences.nightTheme : preferences.dayTheme;
}

export function previewTextSize(value: number) {
  const style = document.documentElement.style;
  const size = validTextSize(value) && value !== 100 ? `${value}%` : '';
  if (style.getPropertyValue(TEXT_SIZE_PROPERTY) !== size) style.setProperty(TEXT_SIZE_PROPERTY, size);
}

let ownsPalette = false;
let previousContrast: string | null | undefined;

function writePalette(preferences: VisualPreferences) {
  const root = document.documentElement;
  const theme = resolveTheme(preferences.mode);
  const id = activeColourTheme(preferences, theme === 'graph-night');
  if (root.dataset.theme === theme && root.dataset.colourTheme === id && root.dataset.appearanceMode === preferences.mode) return;
  root.dataset.theme = theme;
  root.dataset.colourTheme = id;
  root.dataset.appearanceMode = preferences.mode;
  const palette = colourThemes.find(candidate => candidate.id === id);
  if (palette) root.style.setProperty('--lemma-paper', palette.preview.page);
  syncThemeColour(root);
}

function applyDeviceAppearance() {
  const root = document.documentElement;
  const legacy = readAppearance();
  const stored = isFlagOn('v8Look') ? decode(readSaved()) : {};
  const preferences = resolveAppearancePreferences(stored, legacy);
  const customPalette = isMode(stored.mode) || themeFor(stored.dayTheme, 'day') || themeFor(stored.nightTheme, 'night');

  // V7 still owns legacy account hydration. Reapply only device preferences explicitly selected in v8.
  if (customPalette || ownsPalette) writePalette(preferences);
  ownsPalette = Boolean(customPalette);
  previewTextSize(preferences.textSize);
  if (preferences.highContrast) {
    if (previousContrast === undefined) previousContrast = root.getAttribute('data-contrast');
    if (root.dataset.contrast !== 'high') root.dataset.contrast = 'high';
  } else if (previousContrast !== undefined) {
    if (previousContrast === null) root.removeAttribute('data-contrast');
    else root.setAttribute('data-contrast', previousContrast);
    previousContrast = undefined;
  }
}

let booted = false;
export function bootSettingsAppearance() {
  if (typeof window === 'undefined' || !window.matchMedia || booted) return;
  booted = true;
  const sync = () => applyDeviceAppearance();
  const syncStorage = (event: StorageEvent) => {if (event.key === null || event.key === SETTINGS_APPEARANCE_KEY) sync();};
  window.addEventListener('storage', syncStorage);
  window.addEventListener(SURFACE_BETA_CHANGED, sync);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', sync);
  const root = document.documentElement;
  const observer = new MutationObserver(sync);
  observer.observe(root, {attributes: true, attributeFilter: ['data-v8', 'data-theme', 'data-colour-theme', 'data-appearance-mode']});
  sync();
}

export function refreshAppearancePreferences() {
  applyDeviceAppearance();
  window.dispatchEvent(new Event(APPEARANCE_CHANGE));
}

export function writeAppearancePreference<K extends keyof StoredAppearance>(key: K, value: StoredAppearance[K]) {
  const previous = decode(readSaved());
  localStorage.setItem(SETTINGS_APPEARANCE_KEY, JSON.stringify({...previous, [key]: value}));
  refreshAppearancePreferences();
}

function subscribe(notify: () => void) {
  window.addEventListener(APPEARANCE_CHANGE, notify);
  window.addEventListener('lemma-ui-change', notify);
  window.addEventListener('storage', notify);
  return () => {
    window.removeEventListener(APPEARANCE_CHANGE, notify);
    window.removeEventListener('lemma-ui-change', notify);
    window.removeEventListener('storage', notify);
  };
}

function snapshot() {return JSON.stringify([readSaved(), readAppearance(), readMutedBackground()]);}
const serverSnapshot = () => '["{}",{"mode":"auto"},true]';

export function useAppearancePreferences(ui?: UiPreferences | null) {
  const [saved, legacy, muted] = JSON.parse(useSyncExternalStore(subscribe, snapshot, serverSnapshot)) as [string, Appearance, boolean];
  const stored = decode(saved);
  return {stored, muted, preferences: resolveAppearancePreferences(stored, legacy, ui)};
}
