import { ExternalLink, Link2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneySnapshot } from '../../data/money/contract';
import { useRefreshMoney } from '../../data/money/queries';
import { isNative } from '../../platform/native';
import { Button } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { MoneyEmpty, MoneyError, MoneyLink, MoneyRow, PrivateText } from './components';
import { accountName } from './Accounts';
import { formText, SelectField } from './forms';

type Login = { url: string; jobId: string; until: number };

export function KiteSync({ snapshot }: { snapshot: MoneySnapshot }) {
  const [login, setLogin] = useState<Login | null>(null), [opening, setOpening] = useState(false);
  const [refreshing, setRefreshing] = useState(false), [error, setError] = useState('');
  const pending = useRef(false), visited = useRef(false), refreshedJob = useRef<string | null>(null);
  const online = useOnline(), refresh = useRefreshMoney();
  const accounts = snapshot.accounts.filter(row => !row.archived && row.kind === 'investment' && row.liquidity !== 'locked');
  const statusQuery = useQuery({ queryKey: ['money', authOwner(), 'kite-sync', login?.jobId], enabled: Boolean(login && online), retry: false,
    queryFn: () => getMoneyApi().kiteSyncStatus(login!.jobId), refetchInterval: query => {
      const status = query.state.data?.status;
      return login && login.until > Date.now() && status !== 'done' && status !== 'failed' && status !== 'expired' ? 3_000 : false;
    } });
  const status = statusQuery.data?.status;
  const settled = status === 'done' || status === 'failed' || status === 'expired';
  useEffect(() => {
    if (status === 'done' && login && refreshedJob.current !== login.jobId) { refreshedJob.current = login.jobId; void refresh(); }
  }, [status, login, refresh]);
  useEffect(() => {
    if (!login) return;
    function returning() { if (document.visibilityState === 'visible' && visited.current) void refresh(); }
    document.addEventListener('visibilitychange', returning);
    return () => document.removeEventListener('visibilitychange', returning);
  }, [login, refresh]);

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = formText(new FormData(event.currentTarget), 'accountId');
    if (!online || pending.current || !accounts.some(account => account.id === id)) return;
    pending.current = true; setOpening(true); setError('');
    const generation = authGeneration();
    try {
      const result = await getMoneyApi().startKiteSync(id);
      if (generation !== authGeneration()) return;
      const url = new URL(result.url);
      if (url.origin !== 'https://kite.zerodha.com' || url.pathname !== '/connect/login' || url.username || url.password || url.hash || !Number.isInteger(result.expiresInSeconds) || result.expiresInSeconds < 1 || result.expiresInSeconds > 600) throw new Error('Invalid broker sign-in');
      visited.current = false;
      setLogin({ url: url.href, jobId: result.jobId, until: Date.now() + result.expiresInSeconds * 1000 });
    } catch { if (generation === authGeneration()) setError('Kite sync could not start. It needs a configured connection for this account.'); }
    finally { pending.current = false; setOpening(false); }
  }
  async function openNative(link: Login) {
    if (link.until <= Date.now()) { setLogin(null); setError('Prepare a fresh sign-in link.'); return; }
    const generation = authGeneration();
    try { const { Browser } = await import('@capacitor/browser'); if (generation === authGeneration()) { visited.current = true; await Browser.open({ url: link.url }); } }
    catch { setError('Android could not open the Kite sign-in page.'); }
  }
  async function refreshHoldings() {
    setRefreshing(true); setError('');
    try { await refresh(); }
    catch { setError('Could not refresh the portfolio.'); }
    finally { setRefreshing(false); }
  }
  if (snapshot.mode !== 'live') return <MoneyEmpty title="Sign in to connect Kite" action={<MoneyLink to="/money/invest/import">Import investments</MoneyLink>}/>;
  if (!accounts.length) return <MoneyEmpty title="Add the brokerage account first" action={<MoneyLink to="/money/accounts/new" state={{ kind: 'investment' }} primary>Add an account</MoneyLink>}/>;
  return <div className="money-stack">
    {login ? <div className="v7-card money-stack"><MoneyRow title="Continue on Kite" leading={<Link2/>} meta="Kite opens its own sign-in. Return here to refresh your holdings afterward."/>
      {status && <p role="status" className="money-meta">{status === 'done' ? 'Kite holdings imported.' : status === 'failed' ? 'Kite could not verify or return the holdings.' : status === 'expired' ? 'This sign-in link expired.' : status === 'running' ? 'Checking holdings with Kite.' : 'Waiting for sign-in.'}</p>}
      {settled ? status !== 'done' && <Button onClick={() => { setLogin(null); setError(''); }}>Prepare a new sign-in</Button> : isNative() ? <Button variant="primary" disabled={!online} onClick={() => void openNative(login)}>Open Kite sign-in <ExternalLink size={17} aria-hidden="true"/></Button>
        : <a href={login.url} target="_blank" rel="noopener noreferrer" className="v7-button v7-primary money-link-button" onClick={event => {
          if (!online || login.until <= Date.now()) { event.preventDefault(); setLogin(null); setError('Prepare a fresh sign-in link while connected.'); }
          else visited.current = true;
        }}><span>Open Kite sign-in <ExternalLink size={17} aria-hidden="true"/></span></a>}
      <div className="money-actions"><Button loading={refreshing} disabled={!online} onClick={() => void refreshHoldings()}>Refresh holdings</Button><MoneyLink to="/money/invest">Back to portfolio</MoneyLink></div>
    </div> : <form className="v7-card money-form" onSubmit={prepare}>
      <p>Fetch holdings once from Kite. If quantities differ from your recorded lots, review the difference in Lemma.</p>
      <SelectField name="accountId" label="Brokerage account" required defaultValue={accounts.length === 1 ? accounts[0].id : ''}>
        <option value="">Choose account</option>{accounts.map(row => <option key={row.id} value={row.id}><PrivateText>{accountName(row)}</PrivateText></option>)}
      </SelectField>
      {!online && <p className="money-meta">Connect to start a Kite sync.</p>}
      <Button type="submit" variant="primary" loading={opening} disabled={!online}>Prepare Kite sign-in</Button>
    </form>}
    {error && <MoneyError>{error}</MoneyError>}
    <MoneyLink to="/money/invest/import">Import a broker file</MoneyLink>
  </div>;
}
