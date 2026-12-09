import {useState} from 'react';
import {browserSettingsOpen} from '../../../platform/browser';
import {useToast} from '../../../ui/Toast';
import {
  browserLinkLabels, setBrowserLinkPreference, type BrowserLinkPreference,
} from '../../mini/browserPreferences';
import {browserLinksTitle, browserLinkOptions, nativeBrowserSettingsTitle} from '../browserSettings';
import {Group, LinkRow, PickSheet, ValueRow} from './SettingsLists';

export function BrowserSettings({preference, showNativeSettings}: {
  preference?: BrowserLinkPreference;
  showNativeSettings: boolean;
}) {
  const notify = useToast();
  const [picking, setPicking] = useState(false);
  async function openSettings() {
    if (await browserSettingsOpen() !== 'opened') notify('Could not open browser settings. Try again.', {tone: 'danger'});
  }
  function savePreference(value: BrowserLinkPreference) {
    if (!setBrowserLinkPreference(value)) notify('Could not save your browser preference. Try again.', {tone: 'danger'});
  }
  return <div className="v7-settings-body">
    <Group title="On this device">
      {preference && <ValueRow label={browserLinksTitle} value={browserLinkLabels[preference]} onOpen={() => setPicking(true)}/>}
      {showNativeSettings && <LinkRow label={nativeBrowserSettingsTitle} onOpen={() => { void openSettings(); }}/>}
    </Group>
    {preference && picking && <PickSheet title={browserLinksTitle} value={preference} options={browserLinkOptions}
      onPick={savePreference} onClose={() => setPicking(false)}/>}
  </div>;
}
