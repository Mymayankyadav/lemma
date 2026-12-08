import {loadShellFonts} from '../app/shellFonts';
import {bootReduceEffects} from '../ui/v7/effects';
import {applyV8RouteGround} from '../ui/v7/grounds';
import {applyPaper} from '../ui/v7/paper';
import {applyAppearance,readAppearance} from './appearance';
import './v8-tokens.css';
import './v8-roles.css';
import './v8-grounds.css';

/** The consent entry has no AppShell, but shares the device's v8 appearance. */
export function setupV8ConsentAppearance() {
  document.documentElement.setAttribute('data-v8', '');
  loadShellFonts(true);
  bootReduceEffects();
  applyAppearance(readAppearance());
  applyPaper();
  applyV8RouteGround('/oauth/consent');
}
