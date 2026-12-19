/** A hub is ready only when all reads that decide its layout have data.
 * Cached data remains usable after a failed background refresh. Empty is
 * decided by the owner of the list, never by a pending query.
 */
export function hubLoadState(reads: readonly {data: unknown; isError: boolean}[]): 'loading' | 'error' | 'ready' {
  const missing = reads.filter(read => read.data === undefined);
  if (missing.some(read => read.isError)) return 'error';
  return missing.length ? 'loading' : 'ready';
}
