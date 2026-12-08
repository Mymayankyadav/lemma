import {isFlagOn} from '../../flags';
import {SURFACE_BETA_CHANGED,surfaceBetaEnabled} from '../../app/surfaceBeta';
import './paper.css';

/** N157 · U4 S14 paper and sky (flag v7Paper): one choice per theme, kept on this device. */
export const PAPERS = ['grounds', 'plain', 'graph', 'dot', 'ruled'] as const;
export const SKIES = ['grounds', 'clear', 'graph', 'stars'] as const;
export type Paper = typeof PAPERS[number];
export type Sky = typeof SKIES[number];
const PAPER_KEY = 'lemma.v7.paper', SKY_KEY = 'lemma.v7.sky';
const MUTED_KEY = 'lemma.v8.muted-background';

function read<T extends string>(key: string, allowed: readonly T[]): T | undefined {
  try {const value = localStorage.getItem(key) as T | null; return value && allowed.includes(value) ? value : undefined;} catch {return undefined;}
}
// Quiet grounds (the screen-matched backgrounds) are the default with Beta testing.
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
  // Carry over the current theme's explicit choice. Use the other theme only if it is the sole saved choice.
  const current = night ? sky ?? paper : paper ?? sky;
  return current !== 'plain' && current !== 'clear';
}

function saveMutedBackground(muted: boolean) {
  try {localStorage.setItem(MUTED_KEY, muted ? '1' : '0'); visitMuted = undefined;}
  catch {visitMuted = muted;}
}

export function readMutedBackground(): boolean {
  return savedMutedBackground() ?? migratedMutedBackground();
}

export function chooseMutedBackground(muted: boolean) {
  saveMutedBackground(muted);
  applyPaper();
}

/** Put the chosen paper and sky on <html> (the stylesheet draws them; Reduce effects turns them off). */
export function applyPaper(paper?: Paper, sky?: Sky) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (isFlagOn('v8Look')) {
    const saved = savedMutedBackground(), muted = saved ?? migratedMutedBackground();
    if (saved === undefined) saveMutedBackground(muted);
    root.toggleAttribute('data-v8-muted', muted);
    // The Atlas canvas also reads these choices for its own background decoration.
    root.dataset.v7Paper = 'plain';
    root.dataset.v7Sky = 'clear';
    return;
  }
  root.removeAttribute('data-v8-muted');
  const on = isFlagOn('v7Paper');
  if (on) root.setAttribute('data-v7-paper', paper ?? readPaper()); else root.removeAttribute('data-v7-paper');
  if (on) root.setAttribute('data-v7-sky', sky ?? readSky()); else root.removeAttribute('data-v7-sky');
}
export function choosePaper(paper: Paper) {
  try {localStorage.setItem(PAPER_KEY, paper);} catch {/* this visit only */}
  applyPaper(paper, readSky());
}
export function chooseSky(sky: Sky) {
  try {localStorage.setItem(SKY_KEY, sky);} catch {/* this visit only */}
  applyPaper(readPaper(), sky);
}
// Switching the preview updates its default sky while respecting an explicit texture choice.
if(typeof window!=='undefined')window.addEventListener(SURFACE_BETA_CHANGED,()=>applyPaper());
