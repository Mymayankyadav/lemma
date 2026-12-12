export function cut(value: unknown, max: number): string {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const v = s.slice(0, Math.max(0, max - 1));
  return (v.slice(0, Math.max(0, v.lastIndexOf(' '))) || v) + '…';
}
export function capped(s: string, n: number): string { if (s.length<=n) return s;
  const prefix=s.slice(0,n-1);
  return prefix.slice(0,Math.max(prefix.lastIndexOf(' '),prefix.lastIndexOf('\n'),n-80))+'…'; }
export function date(s?: string, timeZone = 'UTC'): string {
  if (!s) return '';
  const instant = new Date(s);
  try {
    return instant.toLocaleDateString('en-GB', {day:'numeric',month:'short',timeZone});
  } catch {
    return instant.toLocaleDateString('en-GB', {day:'numeric',month:'short',timeZone:'UTC'});
  }
}
export function slug(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-/,'').slice(0,40).replace(/-$/,'');
}
export function availableSlug(base: string, used: Set<string>): string {
  let candidate = base;
  for (let i = 2; used.has(candidate); i++) {
    const suffix = '-' + i;
    candidate = base.slice(0, 40 - suffix.length).replace(/-$/, '') + suffix;
  }
  return candidate;
}
export function number(s: string, letter: string): number {
  const m = new RegExp('^' + letter + '(\\d+)$','i').exec(s);
  if (!m) throw new Error('Use ' + letter + ' followed by a number');
  return Number(m[1]);
}
export const MAX_PAGE_LABEL_LENGTH = 12;

export function pageRange(from: string, to?: string): string[] {
  if (!to || from === to) return [from];
  if (!/^\d+$/.test(from) || !/^\d+$/.test(to)) throw new Error('For roman pages, read one page at a time');
  const first = Number(from), last = Number(to);
  const distance = last - first;
  if (distance < 0 || distance >= 5) throw new Error('Read at most 5 consecutive pages');
  const between = Array.from({length: Math.max(0, distance - 1)}, (_, i) => String(first + i + 1));
  return [from, ...between, to];
}

export function printedPageLabels(label: string): string[] {
  return Array.from({length: MAX_PAGE_LABEL_LENGTH - label.length + 1}, (_, i) =>
    label.padStart(label.length + i, '0'));
}
export function normalizedFront(s: string): string {
  // Mathematical case and notation can change the answer. Only normalize
  // canonical Unicode and whitespace before deciding to discard a duplicate.
  return s.normalize('NFC').replace(/\s+/g,' ').trim();
}
/** PDF indexes are one-based integers; source labels may also be roman. */
export function validPdfPageIndex(value:string):boolean{
 return /^\d+$/.test(value)&&Number(value)>=1
}
