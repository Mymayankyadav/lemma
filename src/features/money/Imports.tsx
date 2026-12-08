import { Check, FileUp, Landmark, TriangleAlert } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { parseStatementCsv, parseStatementRows, sha256, type StatementParseResult, type StatementHints } from '../../../supabase/functions/_shared/money/evidence';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { ImportBatch, ImportProof, ImportRow, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import { Button, Field, Picker, Sheet } from '../../ui/v7/components';
import { ProofEnd } from '../../ui/v7/ProofEnd';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneyRow, MoneySection, PrivateText, useMoneyPrivacy } from './components';
import { accountName } from './Accounts';
import { useMoneyAction } from './actions';
import { MoneyDateChoices, formText, SelectField } from './forms';
import { hiddenAmount, maskMoney, moneyViewDate, moneyDate, moneyText, parseRupees } from './format';
import { useMoneyImportFile } from './importFile';

const statusLabels: Record<ImportBatch['status'], string> = { parsed: 'Ready for review', needs_review: 'Needs a look', committed: 'Committed', rolled_back: 'Rolled back', failed: 'Proof failed' };
function proofRows(proofs: ImportProof[]) {
  return proofs.map(proof => <MoneyRow key={proof.key} title={<PrivateText>{proof.label}</PrivateText>} meta={proof.detail || proof.row ? <><PrivateText>{proof.detail}</PrivateText>{proof.row && <span> · Row {proof.row}</span>}</> : undefined}
    leading={proof.passed ? <Check/> : <TriangleAlert/>} trailing={<span className="money-chip" data-tone={proof.passed ? 'good' : 'warning'}>{proof.passed ? 'Pass' : 'Check'}</span>}/>);
}

function importProofs(parsed: StatementParseResult): ImportProof[] {
  return parsed.proofs.map(proof => ({ key: proof.id, label: proof.label, passed: proof.ok,
    detail: !proof.ok && proof.expected != null && proof.observed != null ? `Expected ${moneyText(proof.expected, { detail: true })} · Read ${moneyText(proof.observed, { detail: true })}` : '', row: proof.row }));
}

export function Imports({ snapshot }: { snapshot: MoneySnapshot }) {
  const { state } = useLocation(), navigate = useNavigate();
  const sharedFile = useMoneyImportFile('/money/import');
  const [file, setFile] = useState(sharedFile);
  const [unlock, setUnlock] = useState(false);
  const [manual, setManual] = useState(false);
  const [result, setResult] = useState<StatementParseResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const job = useRef<AbortController | null>(null);
  const fileId = useId();
  const action = useMoneyAction();
  const online = useOnline();
  const { hidden } = useMoneyPrivacy();
  const accounts = snapshot.accounts.filter(account => !account.archived);
  const [accountId, setAccountId] = useState(() => accounts.some(account => account.id === state?.accountId) ? String(state.accountId) : accounts.length === 1 ? accounts[0].id : '');
  const labels = accounts.map(account => hidden ? maskMoney(accountName(account)).replaceAll(hiddenAmount, 'hidden amount') : accountName(account));
  const choices = accounts.map((account, index) => {
    const label = labels[index];
    const duplicate = labels.filter(candidate => candidate === label).length > 1;
    return { id: account.id, label: duplicate ? `${label} (${labels.slice(0, index + 1).filter(candidate => candidate === label).length})` : label };
  });
  useEffect(() => () => job.current?.abort(), []);

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (job.current || !file || !online) return;
    const form = new FormData(event.currentTarget);
    const account = accounts.find(row => row.id === accountId);
    if (!account) { setError('Choose the account on the statement.'); return; }
    if (!/\.(csv|tsv|pdf)$/i.test(file.name) || file.size > 16 * 1024 * 1024 || file.size === 0) { setError('Choose a CSV, TSV or PDF under 16 MB.'); return; }
    const password = String(form.get('password') ?? '');
    const passwordField = event.currentTarget.elements.namedItem('password');
    if (passwordField instanceof HTMLInputElement) passwordField.value = '';
    const controller = new AbortController(); job.current = controller;
    const generation = authGeneration(), current = () => !controller.signal.aborted && generation === authGeneration();
    setBusy(true); setError(''); setResult(null);
    try {
      const bytes = await file.arrayBuffer();
      const hash = await sha256(new Uint8Array(bytes));
      if (!current()) return;
      const pdf = /\.pdf$/i.test(file.name);
      const table = pdf ? await (await import('./pdfStatement')).readStatementPdf(bytes, password, controller.signal) : null;
      if (!current()) return;
      const csv = table ? '' : new TextDecoder().decode(bytes);
      const parse = (hints?: StatementHints) => table ? parseStatementRows(table, hints) : parseStatementCsv(csv, hints);
      const raw = parse();
      const provided = raw.statement;
      const cleanMask = account.mask?.replace(/\D/g, '').slice(-4);
      if (provided?.accountMask && cleanMask && cleanMask !== provided.accountMask) { setError('The statement is for a different account. Check the last digits and select the matching account.'); return; }
      const hints = { accountMask: cleanMask || formText(form, 'mask'), periodFrom: formText(form, 'fromOn') || undefined,
        periodTo: formText(form, 'toOn') || undefined, openingMinor: parseRupees(formText(form, 'opening')) ?? undefined,
        closingMinor: parseRupees(formText(form, 'closing')) ?? undefined };
      const parsed = raw.valid ? raw : parse({ accountMask: provided?.accountMask ?? (hints.accountMask || undefined),
        periodFrom: provided?.periodFrom ?? hints.periodFrom, periodTo: provided?.periodTo ?? hints.periodTo,
        openingMinor: provided?.openingMinor ?? hints.openingMinor, closingMinor: provided?.closingMinor ?? hints.closingMinor });
      setResult(parsed);
      const statement = parsed.statement;
      if (!parsed.valid || !statement || statement.openingMinor == null || statement.closingMinor == null || !statement.periodFrom || !statement.periodTo) {
        setError(parsed.issue ?? 'Check the statement details and try again.');
        if (statement && (!statement.accountMask || !statement.periodFrom || !statement.periodTo || statement.openingMinor == null || statement.closingMinor == null)) setManual(true);
        return;
      }
      const rows: ImportRow[] = statement.rows.map(line => ({ id: crypto.randomUUID(), valueOn: line.valueOn, amountMinor: line.creditMinor - line.debitMinor,
        balanceMinor: line.balanceMinor, narrationText: line.narration, reference: line.reference ?? null, disposition: 'create', linkedEntryId: null }));
      if (!current()) return;
      const format = pdf ? 'pdf' : /\.tsv$/i.test(file.name) ? 'tsv' : 'csv';
      const batch = await getMoneyApi().previewImport({ accountId: account.id, fileName: `statement.${format}`, fileHash: hash, template: statement.template,
        openingMinor: statement.openingMinor, closingMinor: statement.closingMinor, fromOn: statement.periodFrom, toOn: statement.periodTo, rows,
        proofs: importProofs(parsed) });
      if (!current()) return;
      await action.refresh();
      if (current()) navigate(`/money/import/${batch.id}`, { replace: true });
    } catch (failure) {
      if (!current()) return;
      if (failure instanceof Error && failure.name === 'StatementPasswordRequired') {
        setUnlock(true);
        setError(password ? 'That password could not open the statement. Try again.' : failure.message);
        if (passwordField instanceof HTMLInputElement) passwordField.focus();
      }
      else setError('Could not read this statement. Try a bank CSV export or check the selected account.');
    } finally { job.current = null; if (current()) setBusy(false); }
  }
  return <div className="money-stack">
    {accounts.length > 0 ? <form className="v7-card money-form" onSubmit={preview}>
      <Picker label="Statement account" value={choices.some(account => account.id === accountId) ? accountId : ''}
        options={choices.map(account => account.id)} optionLabel={id => choices.find(account => account.id === id)?.label ?? 'Choose account'} emptyLabel="Choose account"
        disabled={busy} onChange={id => { setAccountId(id); setError(''); }}/>
      <label className="money-import-file" htmlFor={fileId}>
        <input id={fileId} type="file" accept=".csv,.tsv,.pdf,text/csv,text/tab-separated-values,application/pdf" disabled={busy}
          aria-describedby={`${fileId}-policy`} onChange={event => {
            setFile(event.target.files?.[0] ?? null); setResult(null); setError(''); setUnlock(false); setManual(false);
          }}/>
        <FileUp aria-hidden="true"/>
        <span><strong>Choose a statement</strong><span className="money-meta">PDF or CSV</span></span>
      </label>
      {file && <p className="money-meta" role="status"><PrivateText>{file.name}</PrivateText></p>}
      <p id={`${fileId}-policy`} className="money-meta">Lemma reads the file on this device and saves only the extracted statement data for review.</p>
      {unlock && <Field type="password" name="password" label="PDF password" autoComplete="off" spellCheck={false} autoFocus/>}
      {manual && <fieldset className="money-form"><legend>Statement details missing from the file</legend>
        <div className="money-form-columns"><MoneyDateChoices today={moneyViewDate(snapshot)} name="fromOn" label="Period start" optional/><MoneyDateChoices today={moneyViewDate(snapshot)} name="toOn" label="Period end" optional/></div>
        <div className="money-form-columns"><Field name="opening" label="Opening balance (₹)" inputMode="decimal"/><Field name="closing" label="Closing balance (₹)" inputMode="decimal"/></div>
        <Field name="mask" label="Last digits from statement" inputMode="numeric" maxLength={4} pattern="[0-9]{2,4}"/>
      </fieldset>}
      {!online && <p className="money-meta">Connect to the internet to import a statement.</p>}
      {error && <MoneyError>{error}</MoneyError>}
      <Button type="submit" variant="primary" loading={busy} disabled={!online || !file}><FileUp size={18} aria-hidden="true"/> {isFlagOn('v8Look') ? 'Review statement' : 'Preview statement'}</Button>
    </form> : <MoneyEmpty title="Add a statement account first" action={<MoneyLink to="/money/accounts/new" primary>Add account</MoneyLink>}>Choose the account whose balance this statement explains.</MoneyEmpty>}
    {result && !result.valid && !!result.proofs.length && <MoneySection title="Proof"><div className="v7-card money-list">{proofRows(importProofs(result))}</div></MoneySection>}
    {!!snapshot.imports.length && <MoneySection title="Recent imports"><div className="v7-card money-list">{[...snapshot.imports].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30).map(batch => <MoneyRow key={batch.id} title={<PrivateText>{batch.fileName}</PrivateText>}
      meta={`${moneyDate(batch.fromOn)} to ${moneyDate(batch.toOn)} · ${statusLabels[batch.status]}`} leading={<FileUp/>} to={`/money/import/${batch.id}`}/>)}</div></MoneySection>}
  </div>;
}

export function ImportDetail({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const navigate = useNavigate();
  const [reviewing, setReviewing] = useState<ImportRow | null>(null);
  const [rollback, setRollback] = useState(false);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const action = useMoneyAction();
  const online = useOnline();
  const cursor = cursors.at(-1);
  const cached = snapshot.imports.find(row => row.id === id);
  const query = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'import', id, cursor],
    queryFn: () => getMoneyApi().getImport(id, cursor), enabled: online, retry: false });
  const batch = query.data ?? cached;
  if (!batch && online && query.isPending) return <MoneyLoading/>;
  if (!batch) return <MoneyEmpty title="Import unavailable" action={<MoneyLink to="/money/import">See imports</MoneyLink>}/>;
  const account = snapshot.accounts.find(a => a.id === batch.accountId);
  const open = batch.status === 'parsed' || batch.status === 'needs_review';
  const proofPassed = batch.proofs.length >= 4 && batch.proofs.every(proof => proof.passed);
  const review = batch.rows.filter(row => row.disposition === 'review');
  const complete = cached?.rows.length && (snapshot.mode === 'demo' || cached.rows.length < 50) ? cached.rows : null;
  const summary = batch.summary ?? (complete && {
    rowCount: complete.length, linkedCount: complete.filter(row => row.disposition === 'link').length,
    newCount: complete.filter(row => row.disposition === 'create').length, ignoredCount: complete.filter(row => row.disposition === 'ignore').length,
    reviewCount: complete.filter(row => row.disposition === 'review').length, creditMinor: complete.reduce((sum, row) => sum + Math.max(0, row.amountMinor), 0),
    debitMinor: complete.reduce((sum, row) => sum + Math.max(0, -row.amountMinor), 0),
  });
  const needsReview = summary ? summary.reviewCount > 0 : batch.status === 'needs_review';
  async function command(operation: 'commit' | 'rollback', patch: Record<string, unknown> = {}) {
    const result = await action.doCommand(makeMoneyCommand('money_import_batches', operation, patch, id, batch!.version), {
      label: operation === 'commit' ? 'Statement committed' : 'Import rolled back',
      ...(isFlagOn('v8Look') && operation === 'commit' ? { undo: (receipt: import('../../data/money/contract').MoneyReceipt) => {
        const changed = receipt.changed.find(row => row.resource === 'money_import_batches' && row.id === id);
        return changed ? makeMoneyCommand('money_import_batches', 'rollback', { reason: 'Undo statement commit' }, id, changed.version) : null;
      } } : {}),
    });
    if (result) {
      setRollback(false);
      if (isFlagOn('v8Look') && operation === 'commit') void navigate('/money/spend', { replace: true });
    }
  }
  async function resolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget), disposition = formText(form, 'disposition'), entryId = formText(form, 'entryId');
    if (!reviewing || (disposition === 'link' && !entryId)) { action.setError('Choose an existing entry to link.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_import_batches', 'resolve', { rowId: reviewing.id, disposition, ...(entryId && disposition === 'link' ? { entryId } : {}) }, id, batch!.version), { label: 'Statement row reviewed' });
    if (result) setReviewing(null);
  }
  return <div className="money-stack">
    <div className="v7-card money-list"><p className="money-meta money-list-note">{statusLabels[batch.status]}</p><MoneyRow title={<PrivateText>{accountName(account)}</PrivateText>} leading={<span className="money-entry-icon"><Landmark/></span>}
      meta={`${moneyDate(batch.fromOn)} to ${moneyDate(batch.toOn)}${summary ? ` · ${summary.rowCount} rows` : ''}`}/></div>
    <MoneySection title="Proof"><div className="v7-card money-list">
      {proofRows(batch.proofs)}
      {summary && <MoneyRow title={<><Amount minor={batch.openingMinor} detail/> + <Amount minor={summary.creditMinor} detail/> − <Amount minor={summary.debitMinor} detail/> = <Amount minor={batch.closingMinor} detail/></>} meta={batch.template}/>}
    </div></MoneySection>
    <MoneySection title="Statement rows"><div className="v7-card money-list">
      {summary && <MoneyRow title={`${summary.linkedCount} linked to existing entries`} meta={`${summary.newCount} new · ${summary.ignoredCount} ignored · ${summary.reviewCount} need a look`}/>}
      {open && review.map(row => <MoneyRow key={row.id} title={<PrivateText>{row.narrationText}</PrivateText>} meta={moneyDate(row.valueOn)}
        trailing={<Amount minor={row.amountMinor} signed detail/>} onClick={() => { action.setError(null); setReviewing(row); }}/>)}</div></MoneySection>
    {open && (batch.nextCursor || cursors.length > 1) && <div className="money-actions"><Button disabled={cursors.length < 2 || query.isFetching} onClick={() => setCursors(old => old.slice(0, -1))}>Previous rows</Button>
      <Button disabled={!batch.nextCursor || query.isFetching} onClick={() => setCursors(old => [...old, batch.nextCursor ?? undefined])}>More statement rows</Button></div>}
    {batch.status === 'committed' && <MoneySection title="Reconciliation"><div className="v7-card money-stack">
      <MoneyRow title="Opening" trailing={<Amount minor={batch.openingMinor} detail/>}/><MoneyRow title="Closing" trailing={<Amount minor={batch.closingMinor} detail/>}/>
      {proofPassed && summary && !summary.ignoredCount && <p className="money-balanced">Balanced <ProofEnd large/></p>}
    </div></MoneySection>}
    {action.error && !reviewing && !rollback && <MoneyError>{action.error}</MoneyError>}
    {open && <><Button variant="primary" loading={action.busy} disabled={!online || !proofPassed || needsReview} onClick={() => void command('commit')}>Commit import</Button>
      {(!online || !proofPassed || needsReview) && <p className="money-meta">{!online ? 'Connect to commit the statement.' : !proofPassed ? 'Resolve the failed proofs before committing.' : 'Review all flagged statement rows before committing.'}</p>}</>}
    {batch.status === 'committed' && <Button variant="ghost" onClick={() => { setRollback(true); action.setError(null); }}>Roll back import</Button>}
    {reviewing && <Sheet open title="Review statement row" onClose={() => { if (!action.busy) setReviewing(null); }} className="money-sheet">
      <form className="money-form" onSubmit={resolve}>
        <p><PrivateText>{reviewing.narrationText}</PrivateText> · <Amount minor={reviewing.amountMinor} detail signed/></p>
        <SelectField name="disposition" label="What should happen?" defaultValue="create"><option value="create">Create new entry</option><option value="link">Link to existing entry</option><option value="ignore">Ignore this row</option></SelectField>
        <SelectField name="entryId" label="Entry to link"><option value="">Choose if linking</option>{snapshot.entries.filter(row => row.accountId === batch.accountId && row.amountMinor === reviewing.amountMinor).map(row => <option key={row.id} value={row.id}><PrivateText>{`${moneyDate(row.valueOn)} · ${row.merchantText || 'Entry'}`}</PrivateText></option>)}</SelectField>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy} disabled={!online}>Save row review</Button>
      </form>
    </Sheet>}
    {rollback && <Sheet open title="Roll back this import?" onClose={() => { if (!action.busy) setRollback(false); }} className="money-sheet" surfaceRole="S5">
      <form className="money-form" onSubmit={event => { event.preventDefault(); const reason = formText(new FormData(event.currentTarget), 'reason'); if (reason) void command('rollback', { reason }); }}>
        <p>Entries created by this import will have compensating reversals.</p>
        <Field name="reason" label="Reason" maxLength={120} required autoFocus/>{action.error && <MoneyError>{action.error}</MoneyError>}
        <Button variant="primary" destructive type="submit" loading={action.busy} disabled={!online}>Roll back import</Button>
      </form>
    </Sheet>}
  </div>;
}
