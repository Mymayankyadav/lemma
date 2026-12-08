import {isFlagOn} from '../../flags';
import {surfaceBetaEnabled} from '../../app/surfaceBeta';

/** Device preferences are independent of CSS, including in the consent entry. */
export const PAPERS = ['grounds', 'plain', 'graph', 'dot', 'ruled'] as const;
export const SKIES = ['grounds', 'clear', 'graph', 'stars'] as const;
export type Paper = typeof PAPERS[number];
export type Sky = typeof SKIES[number];
export const PAPER_KEY = 'lemma.v7.paper', SKY_KEY = 'lemma.v7.sky';
const MUTED_KEY = 'lemma.v8.muted-background';

function read<T extends string>(key: string, allowed: readonly T[]): T | undefined {
  try {const value = localStorage.getItem(key) as T | null; return value && allowed.includes(value) ? value : undefined;} catch {return undefined;}
}

export function readPaper(): Paper {
  if (isFlagOn('v8Look')) return readMutedBackground() ? 'grounds' : 'plain';
  return read(PAPER_KEY, PAPERS) ?? (surfaceBetaEnabled() ? 'grounds' : 'graph');
}

export function readSky(): Sky {
  if (isFlagOn('v8Look')) return readMutedBackground() ? 'grounds' : 'clear';
  return read(SKY_KEY, SKIES) ?? (surfaceBetaEnabled() ? 'grounds' : 'graph');
}

let visitMuted: boolean | undefined;
function savedMutedBackground(): boolean | undefined {
  const saved = read(MUTED_KEY, ['1', '0']);
  return visitMuted ?? (saved === undefined ? undefined : saved === '1');
}

function migratedMutedBackground(): boolean {
  const paper = read(PAPER_KEY, PAPERS), sky = read(SKY_KEY, SKIES);
  const night = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'graph-night';
  // Carry over the current theme's explicit choice, or the sole saved choice.
  const current = night ? sky ?? paper : paper ?? sky;
  return current !== 'plain' && current !== 'clear';
}

export function saveMutedBackground(muted: boolean) {
  try {localStorage.setItem(MUTED_KEY, muted ? '1' : '0'); visitMuted = undefined;}
  catch {visitMuted = muted;}
}

export function readMutedBackground(): boolean {
  return savedMutedBackground() ?? migratedMutedBackground();
}

export function initializeMutedBackground(): boolean {
  const saved = savedMutedBackground(), muted = saved ?? migratedMutedBackground();
  if (saved === undefined) saveMutedBackground(muted);
  return muted;
}
