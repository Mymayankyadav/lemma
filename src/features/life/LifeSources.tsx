import {Check, CircleAlert, Clock3, Link2Off} from 'lucide-react';
import {useState} from 'react';
import {useMutation, useQueryClient} from '@tanstack/react-query';
import {
  changeIntegration, confirmGmailConnection, integrationQueryKey, integrations, rememberGmailConfirmation,
  type IntegrationState,
} from '../../data/life/integrations';
import {isNative} from '../../platform/native';
import {LifeStatus} from './LifeStates';
import {refreshLifeFeeds} from './LifeQueries';

export function LifeSourceStatus({status}: {status: IntegrationState['status']}) {
  if (status === 'ready') return <LifeStatus icon={Check} tone="positive">Connected</LifeStatus>;
  if (status === 'needs_auth') return <LifeStatus icon={Link2Off} tone="attention">Sign-in required</LifeStatus>;
  if (status === 'error') return <LifeStatus icon={CircleAlert} tone="attention">Sync failed</LifeStatus>;
  if (status === 'quota') return <LifeStatus icon={Clock3}>Waiting to sync</LifeStatus>;
  return <LifeStatus icon={Link2Off}>Disconnected</LifeStatus>;
}

export function LifeReconnect({source, demo, offline}: {source: IntegrationState; demo: boolean; offline: boolean}) {
  const client = useQueryClient();
  const [confirmationError, setConfirmationError] = useState('');
  const refresh = () => Promise.all([
    client.invalidateQueries({queryKey: integrationQueryKey(demo)}), refreshLifeFeeds(client, demo),
  ]);
  const action = useMutation({
    mutationFn: async () => {
      setConfirmationError('');
      const native = isNative();
      const result = await changeIntegration(demo, source.provider, 'connect', source.config, native);
      if (!result.authorize) return true;
      const authorize = new URL(result.authorize);
      if (authorize.origin !== 'https://accounts.google.com' || !result.confirmation) {
        throw new Error('Gmail authorization could not open.');
      }
      rememberGmailConfirmation(result.confirmation);
      if (!native) {
        window.location.assign(authorize.href);
        return false;
      }
      const {Browser} = await import('@capacitor/browser');
      const listener = await Browser.addListener('browserFinished', () => {
        void listener.remove();
        void confirmGmailConnection().then(refresh, (error: unknown) => {
          setConfirmationError(error instanceof Error ? error.message : 'Could not confirm the Gmail connection.');
          void client.invalidateQueries({queryKey: integrationQueryKey(demo)});
        });
      });
      try {await Browser.open({url: authorize.href});}
      catch (error) {await listener.remove(); throw error;}
      return false;
    },
    onSuccess: saved => {if (saved) void refresh();},
  });
  return <div className="life-v8-inline-action">
    <button type="button" className="v8-control v8-action-button life-v8-outline-action"
      aria-label={`Reconnect ${integrations[source.provider].label}`}
      disabled={offline || action.isPending} onClick={() => action.mutate()}>
      {action.isPending ? 'Connecting…' : 'Reconnect'}
    </button>
    {(action.isError || confirmationError) && <p role="alert">{action.error?.message || confirmationError}</p>}
  </div>;
}
