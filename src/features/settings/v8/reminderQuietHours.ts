import type {NotifyPrefs} from '../../../data/types';

export const defaultReminderQuietHours = {start: '22:00', end: '07:00'} as const;

export function reminderQuietHours(prefs?: NotifyPrefs | null): {start: string; end: string} | undefined {
  return prefs?.quiet ?? (prefs?.enabled === true ? undefined : defaultReminderQuietHours);
}
