import {useQueryClient} from '@tanstack/react-query';
import type {SettingsPatch} from '../../../data/api';
import {mergeNotifyPrefs} from '../../../data/notify';
import type {AttentionPrefs, FocusDefaultsPrefs, PlanningPrefs, ReviewBudgetPrefs, Settings} from '../../../data/types';
import {restoreChangedSettings, settingsValuesEqual, useSettingsAutoSave} from './useSettingsAutoSave';
import {useSettingsOwnerMutation, writeOwnerSettings} from './settingsOwnerWrite';

type Editable = Settings & Required<Pick<Settings, 'focusDefaults' | 'reviewBudget' | 'attention' | 'planning' | 'weekStart' | 'clock24h' | 'notify' | 'schedulingAlgorithm'>>;
type EditPatch = Omit<SettingsPatch, 'focusDefaults' | 'reviewBudget' | 'attention' | 'planning'> & {
  focusDefaults?: Partial<FocusDefaultsPrefs>;
  reviewBudget?: Partial<ReviewBudgetPrefs>;
  attention?: Partial<AttentionPrefs>;
  planning?: Partial<PlanningPrefs>;
};

function editableSettings(settings: Settings): Editable {
  return {
    ...settings,
    focusDefaults: {
      mode: 'pomodoro', focus_minutes: 25, break_minutes: 5, long_break_minutes: 15, cycles: 4,
      flowtime_break_ratio: 0.2, long_session_guard_minutes: 120, ...settings.focusDefaults,
    },
    reviewBudget: {cards: 20, minutes: 20, reserve_in_plans: true, ...settings.reviewBudget},
    attention: {drift_prompt: false, urge_prompt: false, ...settings.attention},
    planning: {
      window_start: '08:00', window_end: '22:00', gap_minutes: 10, max_consecutive_minutes: 120,
      daily_minimum_minutes: 20, daily_intention: true, exam_card_mode: 'later', ...settings.planning,
    },
    weekStart: settings.weekStart ?? 1,
    clock24h: settings.clock24h ?? true,
    schedulingAlgorithm: settings.schedulingAlgorithm ?? null,
    notify: settings.notify ?? {},
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Existing settings JSON uses merge patches. A null value clears an absent reminder preference. */
function changes(previous: object, next: object): Record<string, unknown> {
  const before = previous as Record<string, unknown>;
  const after = next as Record<string, unknown>;
  return Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key => {
    const old = before[key], value = after[key];
    if (settingsValuesEqual(old, value)) return [];
    return [[key, record(old) && record(value) ? changes(old, value) : value ?? null]];
  }));
}

export function useAutoSaveSettings(settings: Settings, validate?: (next: Editable, previous: Editable) => void) {
  const cache = useQueryClient();
  const update = useSettingsOwnerMutation(writeOwnerSettings, () => Promise.all(['settings','notify-preview','agenda','atlas-model']
    .map(prefix => cache.invalidateQueries({queryKey: [prefix]}))));
  const {value, save, pending} = useSettingsAutoSave({
    value: editableSettings(settings),
    equal: settingsValuesEqual,
    restore: restoreChangedSettings,
    persist: async (next, previous) => {
      validate?.(next, previous);
      await update.mutateAsync(changes(previous, next) as SettingsPatch);
    },
  });
  return {
    settings: value,
    pending,
    update: (change: EditPatch | ((current: Editable) => EditPatch)) => save(current => {
      const {focusDefaults, reviewBudget, attention, planning, notify, ...patch} = typeof change === 'function' ? change(current) : change;
      return {
        ...current,
        ...patch,
        focusDefaults: {...current.focusDefaults, ...focusDefaults},
        reviewBudget: {...current.reviewBudget, ...reviewBudget},
        attention: {...current.attention, ...attention},
        planning: {...current.planning, ...planning},
        notify: notify ? mergeNotifyPrefs(current.notify, notify) : current.notify,
      };
    }),
  };
}
