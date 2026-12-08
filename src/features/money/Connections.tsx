import { Check, Clipboard, Link2, Shield, TriangleAlert } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { getMoneyApi } from '../../data/money';
import type { MoneyConnection, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Sheet } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { useOnline } from '../../ui/v7/savedCopy';
import { MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';
import { moneyClock, moneyDate } from './format';
import { connectionAccessLabel, connectionPermissions, connectionScopeLabel, connectionSettings, connectionTopics } from './connectionAccess';
import './assets.css';

type ChatApp = '' | 'ChatGPT' | 'Claude' | 'Other';
type AuditCalls = Awaited<ReturnType<ReturnType<typeof getMoneyApi>['grantAudit']>>;
type Audit = { id: string; calls?: AuditCalls; error?: boolean };
const relative = new Intl.RelativeTimeFormat('en-IN', { numeric: 'always', style: 'short' });

function lastUsed(value: string | null) {
  if (!value) return 'Never used';
  const seconds = Math.floor((Date.now() - Date.parse(value)) / 1000);
  if (!Number.isFinite(seconds)) return 'Last use unavailable';
  if (seconds < 60) return 'Last used just now';
  if (seconds < 3600) return 'Last used ' + relative.format(-Math.floor(seconds / 60), 'minute');
  if (seconds < 86400) return 'Last used ' + relative.format(-Math.floor(seconds / 3600), 'hour');
  return 'Last used ' + relative.format(-Math.floor(seconds / 86400), 'day');
}

function demoSignInHref() {
  const url = new URL(window.location.href);
  url.searchParams.set('demo', '0');
  url.hash = '/money/connections';
  return url.pathname + url.search + url.hash;
}

function connectionTime(value: string, zone: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: zone }).format(date);
}

function DeveloperDetails() {
  return <details className="money-connection-developers">
    <summary>For developers</summary>
    <div className="money-stack">
      <p>Use the Money MCP endpoint at <code>/functions/v1/mcp/money</code> on your Lemma server. Have your client send the token in the <code>Authorization</code> header as a bearer credential.</p>
      <p>Your Lemma server must have Money chat enabled. The selected app names the connection. The token authorizes access within the permissions, topics and expiry you set.</p>
    </div>
  </details>;
}

function ConnectionRow({ connection, online, expired, zone, onActivity, onDisconnect }: {
  connection: MoneyConnection; online: boolean; expired: boolean; zone: string; onActivity: () => void; onDisconnect: () => void;
}) {
  const access = connectionAccessLabel(connection.scopes);
  return <article className="v7-card money-stack money-connection-row">
    <div className="money-between"><h3 className="v7-card-title"><Link2 aria-hidden="true"/><PrivateText>{connection.label}</PrivateText></h3>
      <span className="money-chip" data-tone={access === 'Read-only' ? 'good' : 'warning'}>{access}</span></div>
    <p className="money-meta">{connection.scopes.map(connectionScopeLabel).join(' · ')}</p>
    <p className="money-meta">Topics {connection.purposes.map(purpose => connectionTopics.find(topic => topic.id === purpose)?.label ?? 'Additional topic').join(', ')}</p>
    <p className="money-meta">{connection.revokedAt ? 'Disconnected ' + connectionTime(connection.revokedAt, zone)
      : (expired ? 'Expired ' : 'Expires ') + connectionTime(connection.expiresAt, zone)} · {lastUsed(connection.lastUsedAt)}</p>
    <div className="money-actions">
      <Button variant="ghost" disabled={!online} onClick={onActivity}>View activity</Button>
      {!connection.revokedAt && !expired && <Button variant="ghost" disabled={!online} onClick={onDisconnect}>Disconnect</Button>}
    </div>
  </article>;
}

export function Connections({ snapshot }: { snapshot: MoneySnapshot }) {
  const action = useMoneyAction();
  const online = useOnline();
  const [connect, setConnect] = useState(false);
  const [app, setApp] = useState<ChatApp>('');
  const [disconnect, setDisconnect] = useState<MoneyConnection | 'all' | null>(null);
  const [audit, setAudit] = useState<Audit | null>(null);
  const [localError, setLocalError] = useState('');
  const [credential, setCredential] = useState<{ token: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const auditRequest = useRef(0);
  const now = Date.now();
  const active = (row: MoneyConnection) => !row.revokedAt && Date.parse(row.expiresAt) > now;
  const current = snapshot.connections.filter(active);
  const previous = snapshot.connections.filter(row => !active(row));
  const demo = snapshot.mode === 'demo';

  function closeConnection() {
    setConnect(false);
    setCredential(null);
    setLocalError('');
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (demo || !online || action.busy) return;
    const fields = new FormData(event.currentTarget);
    const settings = connectionSettings(fields, app === 'Other' ? formText(fields, 'label') : app);
    if (!settings.patch) { action.setError(settings.error); return; }
    const result = await action.doCommand(makeMoneyCommand('money_grants', 'create', settings.patch));
    if (!result) return;
    const { token, expiresAt } = result.result ?? {};
    if (typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) {
      setCopied(false);
      setCredential({ token, expiresAt: typeof expiresAt === 'string' ? expiresAt : '' });
    } else {
      setConnect(false);
      setLocalError('The connection was saved, but its token is unavailable. Disconnect it and create a new connection.');
    }
  }

  async function revoke() {
    if (!disconnect || !online) return;
    const command = disconnect === 'all' ? makeMoneyCommand('money_grants', 'revoke_all', {})
      : makeMoneyCommand('money_grants', 'revoke', {}, disconnect.id, disconnect.version);
    const result = await action.doCommand(command, { label: disconnect === 'all' ? 'All chat connections disconnected' : 'Chat disconnected' });
    if (result) setDisconnect(null);
  }

  async function seeAudit(id: string) {
    const request = ++auditRequest.current;
    setAudit({ id });
    try {
      const calls = await getMoneyApi().grantAudit(id);
      if (request === auditRequest.current) setAudit({ id, calls });
    } catch {
      if (request === auditRequest.current) setAudit({ id, error: true });
    }
  }

  async function copy() {
    if (!credential) return;
    try { await navigator.clipboard.writeText(credential.token); setCopied(true); setLocalError(''); }
    catch { setLocalError('Select the token to copy it manually.'); }
  }

  function list(rows: MoneyConnection[]) {
    return rows.map(connection => <ConnectionRow key={connection.id} connection={connection} online={online} zone={snapshot.settings.timeZone}
      expired={!connection.revokedAt && !active(connection)} onActivity={() => void seeAudit(connection.id)}
      onDisconnect={() => { action.setError(null); setDisconnect(connection); }}/>);
  }

  return <div className="money-stack money-connections">
    <section className="v7-card money-stack">
      <h2 className="v7-card-title">Use Lemma Money in your AI chat app</h2>
      <p>Ask a compatible AI chat app about your money. You choose what it can see and when access ends. You can disconnect anytime.</p>
      {demo ? <div className="money-stack"><p className="money-meta">Chat connections are unavailable in demo mode.</p>
        <a className="v7-button v7-primary money-link-button" href={demoSignInHref()}><span className="v7-button-label">Sign in to connect</span></a></div>
        : online ? <Button variant="primary" onClick={() => { action.setError(null); setLocalError(''); setApp(''); setConnect(true); }}>Connect a chat</Button>
          : <p className="money-meta">Connect to the internet to manage chat access or see activity.</p>}
      <DeveloperDetails/>
    </section>
    {localError && !credential && <MoneyError>{localError}</MoneyError>}
    {!demo && <MoneySection title="Active connections">
      {current.length ? <>{list(current)}<Button variant="ghost" disabled={!online} onClick={() => { action.setError(null); setDisconnect('all'); }}>Disconnect all chats</Button></>
        : <p className="v7-card money-meta">No active chats.</p>}
    </MoneySection>}
    {!!previous.length && <details className="v7-card money-stack money-connection-history">
      <summary>Past connections</summary><div className="money-stack">{list(previous)}</div>
    </details>}
    {connect && <Sheet open title={credential ? 'Connection token' : 'Connect a chat'} onClose={() => { if (!action.busy) closeConnection(); }} className="money-sheet">
      {credential ? <div className="money-stack">
        <p>Copy this private token into the connection settings of your chat app. Lemma shows it once.</p>
        {credential.expiresAt && <p className="money-meta">Access expires {connectionTime(credential.expiresAt, snapshot.settings.timeZone)}.</p>}
        <code className="money-token">{credential.token}</code>
        <Button onClick={() => void copy()}><Clipboard size={18} aria-hidden="true"/> {copied ? 'Copied' : 'Copy token'}</Button>
        <DeveloperDetails/>
        {localError && <MoneyError>{localError}</MoneyError>}
        <Button variant="primary" onClick={closeConnection}>Done</Button>
      </div> : <form className="money-form money-connection-form" onSubmit={create}>
        <SelectField label="Chat app" value={app} required onChange={event => setApp(event.target.value as ChatApp)}>
          <option value="">Choose an app</option><option>ChatGPT</option><option>Claude</option><option value="Other">Another chat app</option>
        </SelectField>
        {app === 'Other' && <Field label="App name" name="label" maxLength={120} required/>}
        <fieldset className="money-stack"><legend>What can it read?</legend>
          {connectionPermissions.filter(permission => !permission.write).map(permission => <label key={permission.id} className="money-connection-permission money-check">
            <input type="checkbox" name={permission.id} defaultChecked={permission.id === 'money.context.basic'}/>
            <span><strong>{permission.label}</strong><span className="money-meta">{permission.detail}</span></span>
          </label>)}
        </fieldset>
        <fieldset className="money-stack"><legend>What can you ask about?</legend>
          <div className="money-connection-topics">{connectionTopics.map(topic => <label key={topic.id} className="money-check"><input type="checkbox" name={topic.id} defaultChecked={topic.id === 'general'}/>{topic.label}</label>)}</div>
        </fieldset>
        <details className="money-connection-developers">
          <summary>Allow changes</summary><fieldset className="money-stack"><legend className="v7-sr-only">Write permissions</legend>
            {connectionPermissions.filter(permission => permission.write).map(permission => <label key={permission.id} className="money-connection-permission money-check">
              <input type="checkbox" name={permission.id}/>
              <span><strong>{permission.label}</strong><span className="money-meta">{permission.detail}</span></span>
            </label>)}
          </fieldset>
        </details>
        <Field label="Access expires in (days)" name="days" type="number" min={1} max={30} defaultValue={30} required/>
        <p className="money-meta">Access starts read-only unless you allow changes. Disconnect anytime from this screen. View activity shows the most recent requests.</p>
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <Button variant="primary" type="submit" loading={action.busy} disabled={!online}>Create connection</Button>
      </form>}
    </Sheet>}
    {disconnect && <Sheet open title={disconnect === 'all' ? 'Disconnect all chats?' : 'Disconnect this chat?'} onClose={() => { if (!action.busy) setDisconnect(null); }} className="money-sheet" surfaceRole="S5">
      <div className="money-stack"><p><PrivateText>{disconnect === 'all' ? 'Every current Money connection will lose access.' : `${disconnect.label} will lose access to Money.`}</PrivateText></p>
        {action.error && <MoneyError>{action.error}</MoneyError>}<div className="money-actions"><Button onClick={() => setDisconnect(null)}>Keep access</Button>
          <Button destructive variant="primary" loading={action.busy} disabled={!online} onClick={() => void revoke()}>Disconnect</Button></div>
      </div>
    </Sheet>}
    {audit && <Sheet open title="Connection activity" onClose={() => { auditRequest.current++; setAudit(null); }} className="money-sheet">
      {audit.error ? <MoneyError retry={() => void seeAudit(audit.id)}>Could not load connection activity.</MoneyError> : !audit.calls
        ? <p role="status" className="money-meta">Loading activity…</p>
        : audit.calls.length ? <div className="v7-card money-list">{audit.calls.map((call, index) => <MoneyRow key={index} leading={<Shield/>}
          title={<PrivateText>{call.summary || call.tool}</PrivateText>} meta={`${connectionTime(call.at, snapshot.settings.timeZone)} · ${connectionTopics.find(topic => topic.id === call.purpose)?.label ?? 'Money'}`}/>)}</div>
          : <p>No requests recorded for this connection.</p>}
    </Sheet>}
  </div>;
}

export function MoneyProposalDetail({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const action = useMoneyAction(), navigate = useNavigate();
  const { hidden } = useMoneyPrivacy();
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null);
  const proposal = snapshot.proposals.find(row => row.id === id);
  if (!proposal) return <MoneyEmpty title="Money proposal unavailable" action={<MoneyLink to="/proposals">Open Inbox</MoneyLink>}/>;
  const active = proposal.status === 'pending' && Date.parse(proposal.expiresAt) > Date.now();
  const fresh = proposal.snapshotHash === snapshot.watermark;
  async function decide() {
    if (!confirm || !proposal || !active || (confirm === 'approve' && (!fresh || hidden))) return;
    const result = await action.doCommand(makeMoneyCommand('money_proposals', confirm, {}, proposal.id, proposal.version),
      { label: confirm === 'approve' ? 'Proposal approved' : 'Proposal rejected' });
    if (result) navigate('/proposals', { replace: true });
  }
  return <div className="money-stack"><ShowAmounts/>
    <div className="v7-card money-stack"><h2 className="money-figure-xl"><PrivateText>{proposal.title}</PrivateText></h2>
      <p><PrivateText>{proposal.reason}</PrivateText></p>
      <p className="money-meta">{proposal.kind} · Expires {moneyDate(proposal.expiresAt)} at {moneyClock(proposal.expiresAt)} · Version {proposal.version}</p>
      {!active && <p className="money-chip" data-tone="warning"><TriangleAlert aria-hidden="true"/>{proposal.status === 'pending' ? 'Expired' : proposal.status}</p>}
    </div>
    <MoneySection title="What changes"><div className="v7-card money-list">{proposal.effects.length ? proposal.effects.map((effect, index) => <MoneyRow key={index} title={<PrivateText>{effect}</PrivateText>} leading={<Check/>}/>)
      : <MoneyRow title="Review the proposed change details"/>}</div></MoneySection>
    <details className="v7-card money-stack"><summary>Change details</summary>
      {hidden ? <p className="money-meta">Show amounts to review the full proposed values.</p> : <pre className="money-raw-proof">{JSON.stringify(proposal.patch, null, 2)}</pre>}
      <p className="money-meta">Evidence snapshot {proposal.snapshotHash}</p>
    </details>
    {active && !fresh && <MoneyError>Money figures changed since this proposal was prepared. Ask for an updated proposal before approving.</MoneyError>}
    {active && <div className="money-actions"><Button variant="primary" disabled={!fresh || hidden} onClick={() => { action.setError(null); setConfirm('approve'); }}>Approve proposal</Button>
      <Button onClick={() => { action.setError(null); setConfirm('reject'); }}>Reject</Button></div>}
    {confirm && <Sheet open title={confirm === 'approve' ? 'Approve this proposal?' : 'Reject this proposal?'} onClose={() => { if (!action.busy) setConfirm(null); }} className="money-sheet" surfaceRole="S5">
      <div className="money-stack"><p><PrivateText>{proposal.title}</PrivateText></p>{action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button onClick={() => setConfirm(null)}>Back</Button><Button variant="primary" destructive={confirm === 'reject'} loading={action.busy} onClick={() => void decide()}>{confirm === 'approve' ? 'Approve' : 'Reject proposal'}</Button></div>
      </div>
    </Sheet>}
  </div>;
}
