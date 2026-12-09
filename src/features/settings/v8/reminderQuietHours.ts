import type {NotifyPrefs} from '../../../data/types';
import {validSettingTime} from './SettingControls';

const defaultReminderQuietHours = {start: '22:00', end: '07:00'} as const;

export function withDefaultReminderQuietHours(saved: NotifyPrefs['quiet']) {
  return {
    start: validSettingTime(saved?.start) ? saved.start : defaultReminderQuietHours.start,
    end: validSettingTime(saved?.end) ? saved.end : defaultReminderQuietHours.end,
  };
}

export function reminderQuietHours(prefs: NotifyPrefs, native: boolean, serverReminders: boolean) {
  const hasSavedRange = validSettingTime(prefs.quiet?.start) && validSettingTime(prefs.quiet?.end);
  const enabled = prefs.enabled === true;
  return {
    range: hasSavedRange || !enabled || !native || serverReminders ? withDefaultReminderQuietHours(prefs.quiet) : undefined,
    serverOnly: enabled && native && serverReminders && !hasSavedRange,
  };
}
