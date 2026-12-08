import {isFlagOn} from '../../flags';
import {SURFACE_BETA_CHANGED} from '../../app/surfaceBeta';
import {PAPER_KEY,SKY_KEY,readPaper,readSky,initializeMutedBackground,saveMutedBackground,type Paper,type Sky} from './paperPreferences';
import './paper.css';

export {PAPERS,SKIES,readPaper,readSky,readMutedBackground,type Paper,type Sky} from './paperPreferences';

export function chooseMutedBackground(muted: boolean) {
  saveMutedBackground(muted);
  applyPaper();
}

/** Put the chosen paper and sky on <html> (the stylesheet draws them; Reduce effects turns them off). */
export function applyPaper(paper?: Paper, sky?: Sky) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (isFlagOn('v8Look')) {
    root.toggleAttribute('data-v8-muted', initializeMutedBackground());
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
