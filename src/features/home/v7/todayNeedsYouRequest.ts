import {currentEffectiveShell, isFlagOn} from '../../../flags';

/** A preference on the existing RPC also works with a database deployed before OS-L52. */
export function withTodayNeedsYou<T extends {setHeader(name: string, value: string): T}>(request: T): T {
  if (!isFlagOn('v8Look') || currentEffectiveShell() !== 'v7') return request;
  const sources = (['life', 'money', 'reader'] as const).filter(isFlagOn);
  return request.setHeader('Prefer', ['lemma-today-needs-you=v8', ...sources].join('.'));
}
