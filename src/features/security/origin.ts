export function exactOrigin(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https:\/\/[a-z0-9.-]+(?::[1-9][0-9]{0,4})?$/.test(value)) return false;
  try {
    const url = new URL(value);
    const labels = url.hostname.split('.');
    return url.origin === value && url.hostname.length <= 253 && labels.length >= 2 &&
      labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
      /^[a-z]/.test(labels.at(-1) ?? '');
  } catch { return false; }
}
