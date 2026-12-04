export const EMBEDDING_DIMENSIONS = 384;
type ModelOptions = {mean_pool: true; normalize: true};
type EmbeddingModel = {run(input: string, options: ModelOptions): Promise<unknown>};

declare const Supabase: {ai: {Session: new (model: 'gte-small') => EmbeddingModel}};
let session: EmbeddingModel | undefined;

export async function embedText(text: string, model?: EmbeddingModel): Promise<number[]> {
  const engine = model ?? (session ??= new Supabase.ai.Session('gte-small'));
  const output = await engine.run(text, {mean_pool: true, normalize: true});
  if (!Array.isArray(output) && !(output instanceof Float32Array)) {
    throw new Error('The embedding model returned an invalid vector');
  }
  const vector: unknown[] = Array.from(output);
  if (vector.length !== EMBEDDING_DIMENSIONS || !vector.every(value => typeof value === 'number' && Number.isFinite(value))
      || !vector.some(value => value !== 0)) {
    throw new Error('The embedding model returned an invalid vector');
  }
  return vector as number[];
}
