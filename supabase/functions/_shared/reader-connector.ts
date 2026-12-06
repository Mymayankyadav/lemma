export const READER_WAIT_MS = 25_000
export const READER_WINDOW_MINUTES = 10

export const READER_DATA_OPERATIONS = {
  reader_layers: ['set', 'clear'],
  reader_figures: ['create', 'update', 'delete'],
  reader_checks: ['create'],
  reader_plans: ['create', 'update'],
} as const
export const READER_OPERATIONS = { ...READER_DATA_OPERATIONS, reader_turns: ['claim', 'renew', 'reply'] } as const
export const isReaderResource = (resource: string) => resource.startsWith('reader_')

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const isReaderId = (value: unknown): value is string =>
  typeof value === 'string' && uuidPattern.test(value)

export function readerCode(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{8}$/i.test(value)) {
    throw Error('Use the reader handoff code shown in Lemma (field: id or handoff).')
  }
  return value.toUpperCase()
}

export async function readerConnectorHash(secret: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}
