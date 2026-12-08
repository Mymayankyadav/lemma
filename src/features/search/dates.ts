export const DAY_MS = 86_400_000;
export const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'] as const;
export const monthPattern = monthNames.map(name => `${name.slice(0, 3)}(?:${name.slice(3)})?`).join('|');

export function civilDay(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function civilInstant(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

export function validDay(day: string): string | null {
  const instant = civilInstant(day);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === day ? day : null;
}

export function shiftDay(day: string, days: number): string {
  return new Date(civilInstant(day) + days * DAY_MS).toISOString().slice(0, 10);
}

export function monthOn(year: number, month: number): string {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 1);
  return date.toISOString().slice(0, 10);
}

export function monthIndex(name: string): number {
  return monthNames.findIndex(month => month.toLowerCase().startsWith(name.toLowerCase()));
}

const numberedDay = `(\\d{1,2})(?:st|nd|rd|th)?`;
const englishDay = new RegExp(`^(?:${numberedDay}\\s+(${monthPattern})|(${monthPattern})\\s+${numberedDay})(?:[ ,]+(\\d{4}))?$`, 'i');

/** Parse an unambiguous civil date. A yearless date is relative to the requested direction. */
export function readCivilDay(input: string, today: string, direction: 'past' | 'future' = 'future'): string | null {
  const text = input.trim().toLowerCase();
  if (text === 'today') return today;
  if (text === 'tomorrow') return shiftDay(today, 1);
  if (text === 'yesterday') return shiftDay(today, -1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return validDay(text);
  const match = englishDay.exec(text);
  if (!match) return null;
  const day = (match[1] ?? match[4]).padStart(2, '0');
  const month = String(monthIndex(match[2] ?? match[3]) + 1).padStart(2, '0');
  const explicit = match[5];
  if (explicit) return validDay(`${explicit}-${month}-${day}`);
  const year = Number(today.slice(0, 4));
  const step = direction === 'future' ? 1 : -1;
  // A leap day can be several years away, and impossible days still fail validation.
  for (let offset = 0; offset <= 8; offset++) {
    const guess = validDay(`${String(year + offset * step).padStart(4, '0')}-${month}-${day}`);
    if (guess && (direction === 'future' ? guess >= today : guess <= today)) return guess;
  }
  return null;
}

export function formatCivilDay(day: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(civilInstant(day));
}
