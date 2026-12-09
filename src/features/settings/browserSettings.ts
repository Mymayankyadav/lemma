import {isFlagOn} from '../../flags';
import {browserSettingsAvailable, useBrowserPeekAvailable} from '../../platform/browser';
import {browserLinkLabels, useBrowserLinkPreference, type BrowserLinkPreference} from '../mini/browserPreferences';

export const browserLinksTitle = 'Open links from Lemma in';
export const nativeBrowserSettingsTitle = 'Open browser settings';
export const browserLinkOptions = (Object.keys(browserLinkLabels) as BrowserLinkPreference[])
  .map(value => ({value, label: browserLinkLabels[value]}));

export function useBrowserSettings() {
  const enabled = isFlagOn('miniBrowser');
  const available = useBrowserPeekAvailable(enabled);
  const choice = useBrowserLinkPreference();
  return {preference: available ? choice : undefined, showNativeSettings: enabled && browserSettingsAvailable()};
}

export type BrowserSettingsState = ReturnType<typeof useBrowserSettings>;
