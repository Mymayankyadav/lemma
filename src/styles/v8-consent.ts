import {loadShellFonts} from '../app/shellFonts';
import {bootReduceEffects} from '../ui/v7/effects';
import {applyV8RouteGround} from '../ui/v7/grounds';
import {initializeMutedBackground} from '../ui/v7/paperPreferences';
import {applyAppearance,readAppearance} from './appearance';

// The consent entry already imports the generated palette. URL assets keep the
// remaining CSS imports out of the flags module graph Vite evaluates in Node.
const styles = [
  new URL('./v8-roles.css', import.meta.url).href,
  new URL('./v8-grounds.css', import.meta.url).href,
  new URL('./v8-screens.css', import.meta.url).href,
];

/** The consent entry has no AppShell, but shares the device's v8 appearance (and the v12 look when it is on: the
 *  consent bar is already a v12 detail bar, which needs data-v12 for its styles). */
export function setupV8ConsentAppearance(v12 = false) {
  const root = document.documentElement;
  root.setAttribute('data-v8', '');
  root.toggleAttribute('data-v12', v12);
  root.setAttribute('data-v8-screen', '');
  styles.forEach((href, index) => {
    const id = `v8-consent-style-${index}`;
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
  });
  loadShellFonts(true);
  bootReduceEffects();
  applyAppearance(readAppearance());
  root.toggleAttribute('data-v8-muted', initializeMutedBackground());
  root.dataset.v7Paper = 'plain';
  root.dataset.v7Sky = 'clear';
  applyV8RouteGround('/oauth/consent');
}
