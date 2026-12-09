import {currentEffectiveShell, isFlagOn} from '../../../flags';
import type {HomeSummary, TodayNeedsYou} from '../../../data/types';

/** Keep every private Today source inside the established, redacted Life boundary.
 * The wire key is additive; neither the study snapshot nor its tab handoff may retain it. */
export function adaptTodayNeedsYou<T extends HomeSummary>(data: T & {needsYou?: TodayNeedsYou}): T {
  const {needsYou, ...home} = data;
  return (needsYou ? {...home, life: {...(home.life ?? {rows: []}), needsYou}} : home) as T;
}

/** A preference on the existing RPC also works with a database deployed before OS-L52. */
export function withTodayNeedsYou<T extends {setHeader(name: string, value: string): T}>(request: T): T {
  if (!isFlagOn('v8Look') || currentEffectiveShell() !== 'v7') return request;
  const sources = (['life', 'money', 'reader'] as const).filter(isFlagOn);
  return request.setHeader('Prefer', ['lemma-today-needs-you=v8', ...sources].join('.'));
}
