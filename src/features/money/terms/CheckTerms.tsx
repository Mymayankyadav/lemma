import { Info } from 'lucide-react';
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { authGeneration, authOwner } from '../../../data/authBoundary';
import { getDemoProfile } from '../../../data/mode';
import type { MoneyAccrualInputs } from '../../../data/money/accrual-inputs';
import { encryptMoneyBackup } from '../../../data/money/backup';
import type { Account, MoneySnapshot } from '../../../data/money/contract';
import { approveVersion, datedEstimate, draftName, estimateInput, otherSources, previewVersion, productCandidates, ratePpm,
  readTerms, termPassage, type ProductRule, type TermVersion } from '../../../data/money/terms';
import { addDays } from '../../../../supabase/functions/_shared/money/stats.ts';
import { Button, Sheet } from '../../../ui/v7/components';
import { Banner, Skeleton } from '../../../ui/v8';
import { MoneySection, ShowAmounts, useMoneyPrivacy } from '../components';
import { SelectField, TextareaField } from '../forms';
import { moneyDate, moneyText, moneyViewDate, parseRupees } from '../format';
import { MoneyField as Field } from '../MoneyField';
import { DepositDates } from './DepositDates';

const ownerKey = (snapshot: MoneySnapshot) => snapshot.mode === 'demo' ? 'demo:' + getDemoProfile() : authOwner() ?? '';
const prettyDate = (date: string) => moneyDate(date).replace(/^\S+ /, '');
function interval(from: string, until: string) {
  if (from === until) return prettyDate(from);
  return (from.slice(0, 7) === until.slice(0, 7) ? String(Number(from.slice(8))) : prettyDate(from)) + '–' + prettyDate(until);
}
const amount = (minor: number | null) => minor === null ? 'Check inputs' : moneyText(minor, { detail: true });
const yearly = (rule: ProductRule) => rule.slabs.map(s => (s.ratePpm / 10000) + '% yearly' +
  (rule.slabs.length > 1 ? ' from ' + amount(s.lowerMinor) : '')).join(' · ');

export function ProductDraft({ snapshot }: { snapshot: MoneySnapshot }) {
  const { hidden } = useMoneyPrivacy();
  const key = ownerKey(snapshot);
  const [name, setName] = useState(() => draftName(key));
  const [saved, setSaved] = useState(false);
  const previous = useRef('');
  const candidates = productCandidates(snapshot.accounts, name);
  if (hidden) return <MoneySection title="Account terms"><ShowAmounts>Show account terms</ShowAmounts></MoneySection>;
  return <MoneySection title="Account terms">
    <div className="v7-card money-stack">
      <Field label="Bank or product" value={name} maxLength={80} autoComplete="off"
        onChange={e => { setName(e.target.value); setSaved(false); }}/>
      {name.trim() && <>
        <p>Draft — add the product to estimate interest</p>
        {candidates.length > 1 && <p>Which account?</p>}
        {candidates.map(account => <Link key={account.id} className="money-action"
          state={{ checkTerms: true }} to={'/money/accounts/' + account.id}>
          Check terms · {account.label.replace(/\d{3,}/g, '••')}{account.mask && ' ••' + account.mask.slice(-2)}</Link>)}
        {!candidates.length && <p>Choose a recorded account to check terms. A name stays outside your totals.</p>}
        <Button disabled={saved} onClick={() => { previous.current = draftName(key); draftName(key, name.trim()); setSaved(true); }}>Keep draft only</Button>
        {saved && <p role="status">Draft kept for this session. <button onClick={() => { draftName(key, previous.current); setName(previous.current); setSaved(false); }}>Undo</button></p>}
      </>}
      <TermsExport snapshot={snapshot}/>
    </div>
  </MoneySection>;
}

function TermsExport({ snapshot }: { snapshot: MoneySnapshot }) {
  const [open, setOpen] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const password = useRef<HTMLInputElement>(null);
  async function download() {
    if (busy || !password.current) return;
    setBusy(true); setError('');
    const generation = authGeneration(), secret = password.current.value;
    password.current.value = '';
    try {
      const versions = await readTerms(snapshot.mode);
      const archive = await encryptMoneyBackup(JSON.stringify({ schemaVersion: 1, money_terms_versions: versions }), secret);
      if (generation !== authGeneration() || !password.current) return;
      const href = URL.createObjectURL(new Blob([archive], { type: 'application/json' }));
      try { const link = document.createElement('a'); link.href = href; link.download = 'money-terms.lemma-money'; link.click(); }
      finally { window.setTimeout(() => URL.revokeObjectURL(href), 1000); }
      setOpen(false);
    } catch { setError('Could not export terms. Check your connection and use at least 12 characters.'); }
    finally { setBusy(false); }
  }
  return open ? <div className="money-stack">
    <p>Export all approved terms and their revisions separately from your Money backup.</p>
    <label>Backup passphrase<input ref={password} type="password" className="v7-field" autoComplete="new-password" minLength={12}/></label>
    {error && <Banner kind="error" title={error}/>}
    <div className="money-actions"><Button disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
      <Button disabled={busy} onClick={() => void download()}>{busy ? 'Exporting…' : 'Download encrypted terms'}</Button></div>
  </div> : <Button onClick={() => setOpen(true)}>Export account terms</Button>;
}

interface TermsProps {
  snapshot: MoneySnapshot;
  account: Account;
  data?: MoneyAccrualInputs;
}
export function CheckTerms(props: TermsProps) {
  const location = useLocation();
  const [open, setOpen] = useState(location.state?.checkTerms === true);
  const { hidden } = useMoneyPrivacy();
  return <MoneySection title="Interest">
    <div className="v7-card money-stack">
      {hidden ? <ShowAmounts>Show interest terms</ShowAmounts> : <Button onClick={() => setOpen(true)}>Check terms</Button>}
    </div>
    {/* The sheet stays while amounts are hidden, so leaving the app cannot empty the form. */}
    {open && <Sheet title="Check terms" open className="money-sheet" onClose={() => setOpen(false)}>
      <TermsPanel {...props}/>
    </Sheet>}
  </MoneySection>;
}

function Source({ version, until }: { version: TermVersion; until?: string }) {
  const { rule } = version;
  const passage = termPassage(version.id);
  return <article className="v7-card money-stack">
    <h3>{until ? 'Through ' + prettyDate(until) : 'From ' + prettyDate(rule.from)} · {yearly(rule)}</h3>
    <p>{rule.eligibility === 'closing' ? 'Closing balance' : 'Deposit principal'} · {rule.method === 'whole' ? 'whole balance' : 'marginal tiers'}
      {' · daily on ' + rule.dayCount + ' · credit ' + rule.cadence + ' · ' + rule.rounding + ' rounding'}</p>
    <details>
      <summary>{rule.issuer} · {moneyDate(rule.documentOn)} · Retrieved {moneyDate(rule.retrievedOn)}</summary>
      <p>{rule.product} · Page {rule.page} · Effective {moneyDate(rule.from)}{rule.until && ' to ' + moneyDate(rule.until)}</p>
      {rule.validThrough && <p>Check again after {moneyDate(rule.validThrough)}</p>}
      {passage && <blockquote>{passage}</blockquote>}
    </details>
  </article>;
}

function TermsPanel({ snapshot, account, data }: TermsProps) {
  const { hidden } = useMoneyPrivacy();
  const today = moneyViewDate(snapshot);
  const query = useQuery({ queryKey: ['money', ownerKey(snapshot), 'product-terms', account.id],
    queryFn: () => readTerms(snapshot.mode, account.id), retry: false });
  const [saved, setSaved] = useState<TermVersion[]>();
  const [pending, setPending] = useState<TermVersion>();
  // Terms from another source, and whether the owner lets the pending ones replace them.
  const [others, setOthers] = useState<TermVersion[]>([]), [replacing, setReplacing] = useState<boolean | null>(null);
  const [editing, setEditing] = useState(false), [review, setReview] = useState(false);
  const [passage, setPassage] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [closed, setClosed] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  if (!saved && query.isPending) return <Skeleton/>;
  if (!saved && query.isLoadingError) return <Banner kind="error" title="Terms unavailable" onRetry={() => void query.refetch()}/>;
  const versions = saved ?? query.data ?? [];
  const last = versions.at(-1);
  const input = estimateInput(account, snapshot, today, data, closed || null);
  const estimate = datedEstimate(input, versions);
  const changed = pending && datedEstimate(input, [...versions, pending]);
  const conflict = estimate.skipped.some(gap => gap.reason === 'conflict');
  const status = pending ? 'Changed — review' : conflict ? 'Conflict' : !last ? 'Draft' :
    estimate.estimatedMinor === null ? 'Unknown' : 'Verified';
  const deposit = account.kind === 'fd' || account.kind === 'rd' ? data?.accounts.find(row => row.id === account.id) : undefined;
  const undecided = others.length > 0 && replacing === null;
  function decide(replace: boolean) {
    if (!pending) return;
    try {
      setPending(previewVersion(versions, account.id, { ...pending.rule, replaces: [] }, today, replace));
      setReplacing(replace); setError('');
    } catch { setReplacing(null); setError('Both sources are already recorded.'); }
    setReview(false);
  }
  const dateDelta = changed?.estimatedMinor != null && estimate.estimatedMinor != null ?
    changed.estimatedMinor - estimate.estimatedMinor : null;
  async function approve() {
    if (!pending || !review || sending.current) return;
    sending.current = true; setBusy(true); setError('');
    const generation = authGeneration();
    try {
      const updated = await approveVersion(snapshot.mode, pending);
      if (generation !== authGeneration()) return;
      termPassage(pending.id, passage);
      setSaved(updated); setPending(undefined); setReview(false); setEditing(false); setPassage('');
      void query.refetch();
      setNotice('Terms approved. Earlier versions are kept in history.');
    } catch {
      setNotice('Checking whether it saved…');
      try {
        const updated = await readTerms(snapshot.mode, account.id);
        if (generation !== authGeneration()) return;
        setSaved(updated);
        if (updated.some(v => v.id === pending.id)) {
          termPassage(pending.id, passage); setPending(undefined); setReview(false); setEditing(false);
          setNotice('Terms approved. Earlier versions are kept in history.');
        } else { setNotice(''); setError('Not saved — try again'); }
      } catch { setNotice(''); setError('Could not check your saved terms. Reopen Check terms when connected.'); }
    } finally { setBusy(false); sending.current = false; }
  }
  return <div className="money-stack">
    {hidden ? <ShowAmounts>Show interest terms</ShowAmounts> : <>
    <h2 className="v7-card-title">{pending?.rule.product ?? last?.rule.product ?? 'Account terms'}</h2>
    <p className="v7-chip">{status}</p>
    {notice && <p role="status">{notice}</p>}
    {error && <Banner kind="error" title={error}/>}
    {!last && !pending && <p>Draft — add the product to estimate interest</p>}
    {conflict && <Banner kind="error" title="Two sources disagree"/>}
    {versions.map((version, i) => {
      const successor = versions.slice(i + 1).find(next => next.rule.replaces.includes(version.id) && next.rule.from > version.rule.from);
      return <Source key={version.id} version={version} until={successor ? addDays(successor.rule.from, -1) : version.rule.until ?? undefined}/>;
    })}
    {last && <>
      {estimate.skipped.map(gap => <p key={gap.from}>
        {gap.reason === 'stale' ? 'Source out of date' : gap.reason === 'conflict' ? 'Two sources disagree' :
          gap.reason === 'balance' ? 'Check inputs' : 'No terms for'} {interval(gap.from, gap.until)}{gap.reason === 'stale' && <Button onClick={() => setEditing(true)}>Update</Button>}</p>)}
      <div className="v7-card money-stack">
        <strong>Estimated interest · {amount(estimate.estimatedMinor)}</strong>
        <p>Estimated outstanding · {amount(estimate.outstandingMinor)}</p>
        {estimate.estimatedMinor !== null && <p>Estimated per day · {amount(estimate.rows.at(-1)?.dailyMinor ?? null)}</p>}
        {estimate.checkCredits && <p>Check credits against the covered dates.</p>}
        {estimate.estimatedMinor !== null && <details><summary>Estimated by day</summary>
          {estimate.rows.map(row => <p key={row.on}>{moneyDate(row.on)} · {amount(row.balanceMinor)} · Estimated {amount(row.dailyMinor)} ·
            {' revision ' + versions.find(v => v.id === row.version)?.revision}</p>)}
        </details>}
        {account.kind === 'fd' && <Field label="Early closure date" type="date" max={today} value={closed} onChange={e => setClosed(e.target.value)}/>}
      </div>
    </>}
    {!!estimate.credits.length && <section className="v7-card money-stack">
      <h3>Credits</h3>
      {estimate.credits.map((row, index) => <p key={index}>{moneyDate(row.on)} · {amount(row.amountMinor)}</p>)}
    </section>}
    <p className="money-meta"><Info aria-hidden="true"/> No account changes or income entries will be made.</p>
    </>}
    {!hidden && pending && changed && <>
      <Source version={pending}/>
      <p>From {moneyDate(pending.rule.from)} · Only this account {account.mask && '••' + account.mask.slice(-2)}</p>
      {others.length > 0 && <fieldset className="money-stack" disabled={busy}>
        <legend>Does this source replace {[...new Set(others.map(v => v.rule.issuer + ' · ' + v.rule.product))].join(', ')}?</legend>
        <label className="money-check"><input type="radio" name="replaces" checked={replacing === true} onChange={() => decide(true)}/> Yes, replace it</label>
        <label className="money-check"><input type="radio" name="replaces" checked={replacing === false} onChange={() => decide(false)}/> No, keep both</label>
      </fieldset>}
      {!undecided && <>
        <p>Estimated before {amount(estimate.estimatedMinor)} · after {amount(changed.estimatedMinor)}</p>
        <p>Estimated difference {amount(dateDelta)}</p>
        <p>Estimated per day before {amount(estimate.rows.at(-1)?.dailyMinor ?? null)} · after {amount(changed.rows.at(-1)?.dailyMinor ?? null)}</p>
      </>}
      <div className="money-actions">
        <Button disabled={busy} onClick={() => { setReview(false); setPending(undefined); setError(''); }}>Cancel</Button>
        {review ? <Button variant="primary" disabled={busy} onClick={() => void approve()}>{busy ? 'Saving…' : 'Approve terms'}</Button> :
          <Button variant="primary" disabled={undecided} onClick={() => setReview(true)}>Review change</Button>}
      </div>
    </>}
    {deposit && <div hidden={hidden || editing || !!pending}>
      <DepositDates deposit={deposit} rule={last?.rule} principalMinor={input.days.at(-1)?.principalMinor ?? null}/>
    </div>}
    {editing ? <div hidden={hidden || !!pending}>
      <RuleEditor previous={last?.rule} account={account} today={today} cancel={() => setEditing(false)}
        preview={(rule, text) => {
          const beside = otherSources(versions, account.id, rule);
          setPending(previewVersion(versions, account.id, rule, today, beside.length > 0)); setOthers(beside); setReplacing(null);
          setPassage(text); setReview(false); setError(''); setNotice('');
        }}/>
    </div> : !hidden && !pending && <Button onClick={() => setEditing(true)}>{last ? 'Revise terms' : 'Add product terms'}</Button>}
  </div>;
}

function RuleEditor({ previous, account, today, cancel, preview }: {
  previous?: ProductRule; account: Account; today: string; cancel: () => void; preview: (rule: ProductRule, passage: string) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [rows, setRows] = useState(previous?.slabs.length ?? 1);
  const [error, setError] = useState('');
  function inspect() {
    const node = form.current!;
    if (!node.reportValidity()) return;
    const fields = new FormData(node);
    const get = (field: string) => String(fields.get(field) ?? '').trim();
    try {
      const rule: ProductRule = { issuer: get('issuer'), product: get('product'), page: Number(get('page')),
        documentOn: get('documentOn'), retrievedOn: get('retrievedOn'), from: get('from'), until: get('until') || null,
        validThrough: get('validThrough') || null, method: get('method') as ProductRule['method'],
        eligibility: get('eligibility') as ProductRule['eligibility'], dayCount: get('dayCount') as ProductRule['dayCount'],
        cadence: get('cadence') as ProductRule['cadence'], rounding: get('rounding') as ProductRule['rounding'],
        slabs: Array.from({ length: rows }, (_, i) => ({ lowerMinor: i === 0 ? 0 : parseRupees(get('from' + i)) ?? -1,
          ratePpm: ratePpm(get('rate' + i)) })), replaces: [] };
      preview(rule, get('passage'));
    } catch { setError('Check the dates, product, source page and increasing rate thresholds. The revision must differ from the current terms.'); }
  }
  return <form className="money-form" ref={form} onSubmit={event => event.preventDefault()}>
    <p>Use a dated product document. Leave account numbers and private details out.</p>
    <Field label="Issuer" name="issuer" required maxLength={80} defaultValue={previous?.issuer}/>
    <Field label="Product" name="product" required maxLength={80} defaultValue={previous?.product}/>
    <Field label="Document date" name="documentOn" type="date" max={today} required/>
    <Field label="Retrieved" name="retrievedOn" type="date" max={today} required/>
    <Field label="Source page" name="page" type="number" min={1} max={9999} required/>
    <TextareaField label="Supporting passage · this session only" name="passage" maxLength={1200}/>
    <Field label="Effective from" name="from" type="date" required/>
    <Field label="Effective through" name="until" type="date"/>
    <Field label="Recheck after" name="validThrough" type="date"/>
    <SelectField name="eligibility" label="Eligible balance" defaultValue={previous?.eligibility ?? (account.kind === 'fd' ? 'principal' : 'closing')}>
      <option value="closing">Daily closing balance</option><option value="principal">Deposit principal</option>
    </SelectField>
    <SelectField name="method" label="Rate basis" defaultValue={previous?.method}>
      <option value="whole">Whole balance</option><option value="marginal">Marginal tiers</option>
    </SelectField>
    {Array.from({ length: rows }, (_, i) => <div key={i} className="money-stack">
      {i > 0 && <Field label="From balance (₹)" inputMode="decimal" name={'from' + i} required
        defaultValue={previous?.slabs[i] ? previous.slabs[i].lowerMinor / 100 : undefined}/>}
      <Field label="Yearly rate (%)" inputMode="decimal" name={'rate' + i} required
        defaultValue={previous?.slabs[i] ? previous.slabs[i].ratePpm / 10000 : undefined}/>
    </div>)}
    <div className="money-actions"><Button type="button" disabled={rows >= 20} onClick={() => setRows(rows + 1)}>Add rate tier</Button>
      {rows > 1 && <Button type="button" onClick={() => setRows(rows - 1)}>Remove last tier</Button>}</div>
    <SelectField name="dayCount" label="Day count" defaultValue={previous?.dayCount}>
      {['actual/365', 'actual/366', 'actual/actual'].map(v => <option key={v}>{v}</option>)}
    </SelectField>
    <SelectField name="cadence" label="Credit cadence" defaultValue={previous?.cadence}>
      {['monthly', 'quarterly', 'yearly', 'maturity'].map(v => <option key={v}>{v}</option>)}
    </SelectField>
    <SelectField name="rounding" label="Round to paise" defaultValue={previous?.rounding}>
      <option value="daily">Daily</option><option value="period">Once per credit period</option>
    </SelectField>
    {error && <Banner kind="error" title={error}/>}
    <div className="money-actions"><Button type="button" onClick={cancel}>Cancel</Button>
      <Button type="button" variant="primary" onClick={inspect}>Preview terms</Button></div>
  </form>;
}
