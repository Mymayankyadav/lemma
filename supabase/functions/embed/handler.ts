const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const REVISION = /^[a-f0-9]{64}$/;

export type MemoryReference = {id: string; user_id: string; revision: string};
type EmbedDependencies = {
  secret: string;
  load(ref: MemoryReference): Promise<string | null>;
  embed(text: string): Promise<number[]>;
  save(ref: MemoryReference, vector: number[]): Promise<boolean>;
};

function equalSecret(provided: string, expected: string) {
  const encoder = new TextEncoder();
  const input = encoder.encode(provided);
  const key = encoder.encode(expected);
  let difference = input.length ^ key.length;
  for (let index = 0; index < key.length; index++) difference |= (input[index] ?? 0) ^ key[index];
  return key.length >= 32 && difference === 0;
}

function memoryReference(event: unknown): MemoryReference | null {
  if (!event || typeof event !== 'object' || !('schema' in event) || event.schema !== 'public'
      || !('table' in event) || event.table !== 'memories' || !('record' in event)) return null;
  const record = event.record;
  if (!record || typeof record !== 'object' ||
      !('id' in record) || typeof record.id !== 'string' || !UUID.test(record.id) ||
      !('user_id' in record) || typeof record.user_id !== 'string' || !UUID.test(record.user_id) ||
      !('revision' in record) || typeof record.revision !== 'string' || !REVISION.test(record.revision)) return null;
  return {id: record.id, user_id: record.user_id, revision: record.revision};
}

export async function handleEmbed(request: Request, deps: EmbedDependencies): Promise<Response> {
  const respond = (data: unknown, status: number) =>
    Response.json(data, {status, headers: {'cache-control': 'no-store'}});
  if (request.method !== 'POST') return respond({error: 'Use POST'}, 405);
  if (!equalSecret(request.headers.get('x-lemma-embed-secret') ?? '', deps.secret)) {
    return respond({error: 'Invalid webhook credentials'}, 401);
  }
  const reference = memoryReference(await request.json().catch(() => null));
  if (!reference) return respond({error: 'Invalid memory reference'}, 400);
  try {
    const text = await deps.load(reference);
    if (text === null) return respond({stored: false}, 200);
    const vector = await deps.embed(text);
    return respond({stored: await deps.save(reference, vector)}, 200);
  } catch {
    return respond({error: 'Memory embedding failed'}, 503);
  }
}
