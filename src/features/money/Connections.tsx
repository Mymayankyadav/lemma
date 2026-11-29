import { Check, Clipboard, Link2, Shield, TriangleAlert } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { getMoneyApi } from '../../data/money';
import type { MoneyConnection, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Field, Sheet } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';
import { moneyClock, moneyDate } from './format';

const permissions = {
  'money.context.basic': 'Safe to spend, allowances and upcoming commitments',
  'money.context.balances': 'Available balances with masked account labels',
  'money.context.supplies': 'Supplies and shopping list',
  'money.context.investments': 'Investment and goal summaries',
  'money.query.entries': 'A bounded search of ledger entries',
  'money.evaluate': 'Evaluate decisions from the evidence',
  'money.record': 'Record eligible manual spending and observations',
  'money.propose': 'Propose changes for your approval',
} as const;
type Scope = keyof typeof permissions;
const presets = [
  { key: 'everyday', label: 'Everyday decisions', days: 30, purposes: ['purchase', 'meal', 'transport'], scopes: ['money.context.basic', 'money.context.supplies', 'money.evaluate', 'money.record', 'money.propose'] },
  { key: 'investment', label: 'Investing chat', days: 7, purposes: ['investment'], scopes: ['money.context.basic', 'money.context.investments', 'money.evaluate', 'money.propose'] },
  { key: 'review', label: 'Monthly review', days: 1, purposes: ['review', 'general'], scopes: ['money.context.basic', 'money.context.balances', 'money.query.entries', 'money.context.investments', 'money.propose'] },
] satisfies { key: string; label: string; days: number; purposes: string[]; scopes: Scope[] }[];

export function Connections({ snapshot }: { snapshot: MoneySnapshot }) {
  const action = useMoneyAction();
  const online = useOnline();
  const [connect, setConnect] = useState(false);
  const [disconnect, setDisconnect] = useState<MoneyConnection | 'all' | null>(null);
  const [audit, setAudit] = useState<{ id: string; calls: Awaited<ReturnType<ReturnType<typeof getMoneyApi>['grantAudit']>> } | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [localError, setLocalError] = useState('');
  const [presetKey, setPresetKey] = useState('everyday');
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const auditRequest = useRef(0);
  const list = snapshot.connections.filter(connection => !connection.revokedAt);
  const preset = presets.find(row => row.key === presetKey) ?? presets[0];
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const label = formText(fields, 'label'), days = Number(formText(fields, 'days'));
    const scopes = preset.scopes.filter(scope => fields.get(scope) === 'on');
    if (!label || !scopes.length || !Number.isInteger(days) || days < 1 || days > 30) { action.setError('Choose a name, at least one permission and a duration from 1 to 30 days.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_grants', 'create', { label, days, purposes: preset.purposes, scopes }));
    if (!result) return;
    const returned = result.result?.token;
    if (typeof returned === 'string' && /^[a-f0-9]{64}$/.test(returned)) { setCopied(false); setToken(returned); }
    else { setConnect(false); }
  }
  async function revoke() {
    if (!disconnect) return;
    const command = disconnect === 'all' ? makeMoneyCommand('money_grants', 'revoke_all', {})
      : makeMoneyCommand('money_grants', 'revoke', {}, disconnect.id, disconnect.version);
    const result = await action.doCommand(command, { label: disconnect === 'all' ? 'All chat connections disconnected' : 'Chat disconnected' });
    if (result) setDisconnect(null);
  }
  async function seeAudit(id: string) {
    const request = ++auditRequest.current;
    setAuditing(true); setLocalError('');
    try { const calls = await getMoneyApi().grantAudit(id); if (request === auditRequest.current) setAudit({ id, calls }); }
    catch { if (request === auditRequest.current) setLocalError('The chat activity could not be loaded.'); }
    finally { if (request === auditRequest.current) setAuditing(false); }
  }
  async function copy() {
    if (!token) return;
    try { await navigator.clipboard.writeText(token); setCopied(true); }
    catch { setLocalError('Copy is unavailable. Select the token to copy it manually.'); }
  }
  return <div className="money-stack">
    {!online && <p className="money-meta">Connect to manage chat access or see its activity.</p>}
    {snapshot.mode === 'demo' && <p className="money-meta">Sign in with a live account to create a chat connection.</p>}
    {localError && !token && <MoneyError>{localError}</MoneyError>}
    {list.length ? <div className="v7-card money-list">{list.map(connection => <div className="money-row-wrap" key={connection.id}>
      <MoneyRow leading={<Link2/>} title={<PrivateText>{connection.label}</PrivateText>} onClick={online && !auditing ? () => void seeAudit(connection.id) : undefined}
        meta={`${connection.purposes.join(', ')} · Expires ${moneyDate(connection.expiresAt)}${connection.lastUsedAt ? ` · last used ${moneyDate(connection.lastUsedAt)}` : ''}`}/>
      <Button variant="ghost" disabled={!online} onClick={() => { action.setError(null); setDisconnect(connection); }}>Disconnect</Button>
    </div>)}</div> : <MoneyEmpty title="No chat connections">Create purpose-limited access for a chat client that supports an Authorization header.</MoneyEmpty>}
    <div className="money-actions"><Button variant="primary" disabled={snapshot.mode === 'demo' || !online} onClick={() => { action.setError(null); setLocalError(''); setConnect(true); }}>Connect a chat</Button>
      {list.length > 0 && <Button variant="ghost" disabled={!online} onClick={() => { action.setError(null); setDisconnect('all'); }}>Disconnect all chats</Button>}</div>
    {connect && <Sheet open title={token ? 'Connection token' : 'Connect a chat'} onClose={() => { if (!action.busy) { setConnect(false); setToken(null); setLocalError(''); } }} className="money-sheet">
      {token ? <div className="money-stack"><p>Copy the token to the Authorization header in the chat client you’re connecting. This is the only time Lemma shows it.</p>
        <code className="money-token">{token}</code><Button onClick={() => void copy()}><Clipboard size={18} aria-hidden="true"/> {copied ? 'Copied' : 'Copy token'}</Button>{localError && <MoneyError>{localError}</MoneyError>}
        <Button variant="ghost" onClick={() => { setToken(null); setConnect(false); setLocalError(''); }}>Done</Button></div>
        : <form className="money-form" onSubmit={create}>
          <Field label="Connection name" name="label" placeholder="e.g. ChatGPT" maxLength={120} required autoFocus/>
          <SelectField label="Purpose" value={presetKey} onChange={event => setPresetKey(event.target.value)}>{presets.map(row => <option key={row.key} value={row.key}>{row.label}</option>)}</SelectField>
          <Field key={preset.key} label="Access for how many days?" name="days" type="number" min={1} max={30} defaultValue={preset.days} required/>
          <fieldset className="money-stack" key={`scopes-${preset.key}`}><legend>Share these permissions</legend>{preset.scopes.map(scope => <label key={scope} className="money-check"><input type="checkbox" name={scope} defaultChecked={scope !== 'money.record'}/>{permissions[scope]}</label>)}</fieldset>
          <p className="money-meta">Purpose limits apply to {preset.purposes.join(', ')}.</p>
          {action.error && <MoneyError>{action.error}</MoneyError>}<Button variant="primary" type="submit" loading={action.busy} disabled={!online}>Create connection</Button>
        </form>}
    </Sheet>}
    {disconnect && <Sheet open title={disconnect === 'all' ? 'Disconnect all chats?' : 'Disconnect this chat?'} onClose={() => { if (!action.busy) setDisconnect(null); }} className="money-sheet" surfaceRole="S5">
      <div className="money-stack"><p>{disconnect === 'all' ? 'Every current Money connection will lose access.' : `${disconnect.label} will lose access to Money.`}</p>
        {action.error && <MoneyError>{action.error}</MoneyError>}<div className="money-actions"><Button onClick={() => setDisconnect(null)}>Keep access</Button>
          <Button destructive variant="primary" loading={action.busy} disabled={!online} onClick={() => void revoke()}>Disconnect</Button></div>
      </div>
    </Sheet>}
    {audit && <Sheet open title="What chat saw" onClose={() => setAudit(null)} className="money-sheet">
      {audit.calls.length ? <div className="money-stack"><ShowAmounts/><div className="v7-card money-list">{audit.calls.map((call, index) => <MoneyRow key={index} leading={<Shield/>}
        title={<PrivateText>{call.summary || call.tool}</PrivateText>} meta={`${moneyDate(call.at)} ${moneyClock(call.at)} · ${call.purpose}`}/>)}</div></div>
        : <p>No calls have been recorded for this connection.</p>}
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
