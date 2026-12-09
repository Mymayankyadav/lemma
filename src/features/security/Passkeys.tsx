import {useRef, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../data/authBoundary';
import {Banner, Skeleton} from '../../ui/v8/Feedback';
import {useSnackbar} from '../../ui/v8/Snackbar';
import {amountCheckName, concealAmounts, confirmAmountPasskey, hasAmountPasskey,
  probeAmountPasskey, removeAmountPasskey, setUpAmountPasskey} from '../money/amountReveal';
import {currentSecurityOwner} from './queries';

export function usePasskeyStatus(generation: number, demo: boolean) {
  return useQuery({
    queryKey: ['security-passkeys', generation, demo],
    enabled: demo || !!authOwner(),
    async queryFn() {
      if (demo) return {available: false, saved: false};
      currentSecurityOwner(generation);
      const available = await probeAmountPasskey();
      currentSecurityOwner(generation);
      return {available, saved: hasAmountPasskey()};
    },
  });
}

export function Passkeys({generation, demo}: {generation: number; demo: boolean}) {
  const status = usePasskeyStatus(generation, demo);
  const {show} = useSnackbar();
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = amountCheckName();
  const data = status.data;

  async function change(add: boolean) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      currentSecurityOwner(generation);
      const confirmed = add ? await setUpAmountPasskey() : await confirmAmountPasskey();
      currentSecurityOwner(generation);
      if (!confirmed) throw new Error('Confirmation cancelled.');
      if (!add) removeAmountPasskey();
      // An enrollment here checks the authenticator without opening Money amounts.
      concealAmounts();
      await status.refetch();
      if (generation === authGeneration()) show({message: add ? 'Device protection set up' : 'Device protection removed'});
    } catch {
      if (generation === authGeneration()) setError(`Could not ${add ? 'set up' : 'remove'} the ${name}. Try again.`);
    } finally {
      setBusy(false);
      working.current = false;
    }
  }

  return <section className="v8-security-card" aria-label="Passkeys" data-setting-id="passkeys">
    <h2>This device</h2>
    <p>{name === 'passkey' ? 'Use a passkey to protect Money amounts on this browser.' : 'Use your Android screen lock to protect Money amounts.'}</p>
    {status.isPending && <Skeleton rows={1} label="Checking passkey status…"/>}
    {status.isError && <Banner kind="error" title="Could not check device protection" onRetry={() => void status.refetch()}/>}
    {data && (data.saved || data.available ? <div className="v8-security-row">
      <span>{data.saved ? 'Set up on this device' : 'Available on this device'}</span>
      <button type="button" className="v8-control v8-action-button v8-security-button" disabled={busy}
        onClick={() => void change(!data.saved)}>{data.saved ? `Remove ${name}` : `Set up ${name}`}</button>
    </div> : <p>{demo ? 'Sign in to set up device protection.' : 'This device cannot set up a passkey.'}</p>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}
