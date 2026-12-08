import {useState} from 'react';
import {browserSettingsOpen} from '../../../platform/browser';
import {useToast} from '../../../ui/Toast';
import {
  browserLinkLabels, setBrowserLinkPreference, type BrowserLinkPreference,
} from '../../mini/browserPreferences';
import {Group, LinkRow, PickSheet, ValueRow} from './SettingsLists';

const linksTitle = 'Open links from Lemma in';
const linkOptions = (Object.keys(browserLinkLabels) as BrowserLinkPreference[]).map(value => ({value, label: browserLinkLabels[value]}));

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
      {preference && <ValueRow label={linksTitle} value={browserLinkLabels[preference]} onOpen={() => setPicking(true)}/>}
      {showNativeSettings && <LinkRow label="Open browser settings" onOpen={() => { void openSettings(); }}/>}
    </Group>
    {preference && picking && <PickSheet title={linksTitle} value={preference} options={linkOptions}
      onPick={savePreference} onClose={() => setPicking(false)}/>}
  </div>;
}
