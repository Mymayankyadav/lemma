import {useState, useSyncExternalStore} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {Copy, Eye, EyeOff} from 'lucide-react';
import {getApi} from '../../../data';
import {authGeneration, onAccountChange} from '../../../data/authBoundary';
import {useSettings} from '../../../data/hooks';
import type {Settings} from '../../../data/types';
import {Banner, Sheet, Skeleton, useSnackbar} from '../../../ui/v8';
import {ConsentDetails} from '../../oauth-consent/ConsentDetails';
import {ConnectorAddress} from '../ConnectorAddress';
import {SettingsGroup} from './SettingControls';
import {captureSettingsOwner, isSettingsOwnerCurrent, settingsOwnerClient, useSettingsOwnerMutation,
  type SettingsOwnerScope} from './settingsOwnerWrite';

export const tutorConnectorHref = '/settings?section=security&view=connections&setting=tutor-connector';

export function tutorConnectorStatus(settings?: Settings) {
  if (!settings?.connectorUrl) return 'Unavailable';
  if (!settings.connectorLastSeenAt) return 'Waiting for your tutor to connect';
  const date = new Date(settings.connectorLastSeenAt);
  const provider = settings.connectorLastClient === 'claude' ? 'Claude' : settings.connectorLastClient === 'chatgpt' ? 'ChatGPT' : 'Tutor';
  return Number.isFinite(date.getTime()) ? `${provider} · Used ${date.toLocaleDateString()}` : `${provider} connected`;
}

export function TutorConnector() {
  useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const scope = captureSettingsOwner();
  const key = scope.mode === 'demo' ? `demo:${scope.profile}` : `account:${scope.generation}`;
  return <TutorConnectorControls key={key} scope={scope}/>;
}

function TutorConnectorControls({scope}: {scope: SettingsOwnerScope}) {
  const settings = useSettings(), cache = useQueryClient(), snackbar = useSnackbar();
  const rotate = useSettingsOwnerMutation(async (_: void, scope) => {
    if (scope.mode === 'demo') {await getApi().rotateConnectorSecret();return;}
    const {db, owner, verify} = await settingsOwnerClient(scope);
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const secret = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    verify();
    const {data, error} = await db.from('settings').update({connector_secret: secret}).eq('user_id', owner).select('user_id').single();
    verify();
    if (error || data?.user_id !== owner) throw new Error('Could not replace the connector address.');
  }, () => cache.invalidateQueries({queryKey: ['settings']}));
  const [revealed, setRevealed] = useState(false), [replacing, setReplacing] = useState(false);
  const url = settings.data?.connectorUrl;

  async function copy() {
    if (!url || !isSettingsOwnerCurrent(scope)) return;
    try {
      await navigator.clipboard.writeText(url);
      if (isSettingsOwnerCurrent(scope)) snackbar.show({message: 'Connector address copied'});
    } catch {if (isSettingsOwnerCurrent(scope)) snackbar.show({message: 'Could not copy the connector address.'});}
  }

  async function replaceAddress() {
    if (rotate.isPending || !isSettingsOwnerCurrent(scope)) return;
    try {
      await rotate.mutateAsync();
      if (!isSettingsOwnerCurrent(scope)) return;
      setRevealed(false);
      setReplacing(false);
      snackbar.show({message: 'New connector address created. Reconnect your tutor.'});
    } catch { /* The confirmation keeps the error beside its action. */ }
  }

  return <SettingsGroup title="Private MCP connector address" id="tutor-connector">
    {settings.isPending ? <Skeleton label="Loading the tutor connector" rows={2} /> : settings.isError ?
      <Banner kind="error" title="Connector address unavailable" onRetry={() => {void settings.refetch();}} /> : <>
      <p className="settings-secondary" data-setting-id="tutor-connector-status">{tutorConnectorStatus(settings.data)}</p>
      {url && <div className="settings-tutor-address" data-setting-id="connector-address">
        <p>Anyone with this private address can use the Lemma workspace tools. Share it only with a chat app you trust.</p>
        <ConnectorAddress value={revealed ? url : url.replace(/\/[^/]+$/, '/••••••')} />
        <div className="settings-subject-glyphs">
          <button type="button" className="v8-control v8-action-button" aria-pressed={revealed} onClick={() => setRevealed(value => !value)}>
            <span className="v8-icon" aria-hidden="true">{revealed ? <EyeOff /> : <Eye />}</span>{revealed ? 'Hide address' : 'Show address'}</button>
          <button type="button" className="v8-control v8-action-button" onClick={() => {void copy();}}>
            <span className="v8-icon" aria-hidden="true"><Copy /></span>Copy address</button>
        </div>
      </div>}
      <ConsentDetails canRead="Workspace records the connector can access, including paths, sources, cards, tasks, calendar and study history."
        canPropose="Draft study plans, cards and changes. The address also allows direct additions, edits and deletions, and lets the chat approve or reject proposals."
        cannot="Delete your Lemma account or use this address as a Money or Life Browser grant."
        expires="The address stays valid until you replace it."
        revoke="Replace the address to disconnect chats using the old one. The change can take up to a minute to reach existing connections." />
      {url && <button type="button" className="v8-control v8-action-button settings-outlined" data-setting-id="replace-connector-address"
        onClick={() => {rotate.reset(); setReplacing(true);}}>Replace address</button>}
    </>}
    <Sheet open={replacing} title="Replace connector address" onClose={() => {if (!rotate.isPending) setReplacing(false);}}
      primary={{label: 'Replace address', onClick: () => {void replaceAddress();}, disabled: rotate.isPending}}>
      <p>Chats using the old address will lose workspace access within a minute. Reconnect only the chats you want to keep using.</p>
      {rotate.isError && <p role="alert">Could not replace the connector address. Try again.</p>}
    </Sheet>
  </SettingsGroup>;
}
