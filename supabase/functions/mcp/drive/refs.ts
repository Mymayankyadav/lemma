const opaque = /^[A-Za-z0-9_-]{8,96}$/;
export function isDriveRef(value: unknown): value is string {
  return typeof value === 'string' && opaque.test(value);
}
export function driveRef(value: unknown): string {
  if (!isDriveRef(value)) throw new Error('Invalid Drive reference');
  return value;
}
