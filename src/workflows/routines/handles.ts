/** A routine's owner input handle can initialize the checkpoint only. It
 * must never become a host result, a delegated input, or an approval. */
export const routineRef = (v: unknown): v is string => typeof v === 'string' && v.startsWith('rt1_')
export const validRoutineRef = (v: unknown): v is string =>
  routineRef(v) && /^rt1_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)
