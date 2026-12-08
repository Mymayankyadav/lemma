import {loadShellFonts} from '../app/shellFonts';
import {bootReduceEffects} from '../ui/v7/effects';
import {applyV8RouteGround} from '../ui/v7/grounds';
import {initializeMutedBackground} from '../ui/v7/paperPreferences';
import {applyAppearance,readAppearance} from './appearance';

// flags.ts is also read by Vite's Node configuration. URL assets keep that module
// graph free of CSS imports while Vite copies the same styles into the app build.
const styles = [
  new URL('./v8-tokens.css', import.meta.url).href,
  new URL('./v8-roles.css', import.meta.url).href,
  new URL('./v8-grounds.css', import.meta.url).href,
];

/** The consent entry has no AppShell, but shares the device's v8 appearance. */
export function setupV8ConsentAppearance() {
  const root = document.documentElement;
  root.setAttribute('data-v8', '');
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
