import { Check, FileUp, Landmark, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { isFlagOn } from '../../flags';
import { sha256 } from '../../../supabase/functions/_shared/money/evidence';
import { authGeneration } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneySnapshot } from '../../data/money/contract';
import type { InvestmentImportKind, InvestmentImportPreview } from '../../data/money/investment-report';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Field } from '../../ui/v7/components';
import { ProofEnd } from '../../ui/v7/ProofEnd';
import { useOnline } from '../../ui/v7/savedCopy';
import { MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText } from './components';
import { accountName } from './Accounts';
import { useMoneyAction } from './actions';
import { MoneyDateChoices, formText, SelectField } from './forms';
import { moneyViewDate, moneyDate, parseRupees } from './format';
import { useMoneyImportFile } from './importFile';
import { parseInvestmentImport } from './parseInvestmentImport';

const kindLabels: Record<InvestmentImportKind, string> = { cas: 'Detailed mutual fund CAS', depository: 'Depository holdings', tradebook: 'Broker tradebook', epf: 'EPF passbook table' };
const kindHelp: Record<InvestmentImportKind, string> = {
  cas: 'Choose a selectable-text Detailed CAS PDF or text export with its declared valuation date.',
  depository: 'Choose a CSV or TSV table with ISIN, Units, Price, Value and a Total row.',
  tradebook: 'Choose a tradebook CSV with stable trade IDs and net totals from the contract notes.',
  epf: 'Choose a CSV or TSV passbook table and enter the two opening balances stated on the passbook.',
};
const acceptedExtensions: Record<InvestmentImportKind, string> = { cas: '.pdf,.txt', depository: '.csv,.tsv', tradebook: '.csv', epf: '.csv,.tsv' };

function ImportProofRows({ proofs }: { proofs: InvestmentImportPreview['proofs'] }) {
  const failed = proofs.filter(proof => !proof.ok), passed = proofs.filter(proof => proof.ok);
  return <div className="v7-card money-list">
    {!!passed.length && <MoneyRow leading={<Check/>} title={`${passed.length} ${passed.length === 1 ? 'check passed' : 'checks passed'}`}/>}
    {(failed.length ? failed : passed).slice(0, 12).map((proof, index) => <MoneyRow key={`${proof.id}-${index}`} leading={proof.ok ? <Check/> : <TriangleAlert/>}
      title={proof.label} meta={proof.row ? `Row ${proof.row}` : undefined} trailing={<span className="money-chip" data-tone={proof.ok ? 'good' : 'warning'}>{proof.ok ? 'Pass' : 'Check'}</span>}/>)}
  </div>;
}

export function InvestmentImport({ snapshot }: { snapshot: MoneySnapshot }) {
  const navigate = useNavigate();
  const [kind, setKind] = useState<InvestmentImportKind>('cas');
  const sharedFile = useMoneyImportFile('/money/invest/import');
  const [file, setFile] = useState(sharedFile);
  const [preview, setPreview] = useState<InvestmentImportPreview | null>(null);
  const [proofs, setProofs] = useState<InvestmentImportPreview['proofs']>([]);
  const [rowCount, setRowCount] = useState(0);
  const [password, setPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const online = useOnline(), action = useMoneyAction();
  const working = useRef<AbortController | null>(null);
  const accounts = snapshot.accounts.filter(row => !row.archived && (kind === 'epf' ? row.kind === 'epf' : row.kind === 'investment'));
  const hasInvestmentAccount = snapshot.accounts.some(row => !row.archived && (row.kind === 'investment' || row.kind === 'epf'));
  const cash = snapshot.accounts.filter(row => !row.archived && ['bank', 'cash', 'wallet', 'upi_lite'].includes(row.kind));
  useEffect(() => () => working.current?.abort(), []);
  if (!hasInvestmentAccount) return <MoneyEmpty title="Add an investment account first" action={<div className="money-actions"><MoneyLink to="/money/accounts/new" state={{ kind: 'investment' }} primary>Add investment account</MoneyLink><MoneyLink to="/money/accounts/new" state={{ kind: 'epf' }}>Add EPF account</MoneyLink></div>}>The account keeps imported holdings and records connected.</MoneyEmpty>;

  async function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !online || working.current) return;
    const fields = new FormData(event.currentTarget);
    const accountId = formText(fields, 'accountId'), asOfOn = formText(fields, 'asOfOn');
    const settlement = formText(fields, 'cashAccountId');
    if (!accounts.some(row => row.id === accountId) || !asOfOn || kind === 'tradebook' && !cash.some(row => row.id === settlement)) { setError('Choose the holding account, document date and settlement account where requested.'); return; }
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (!extension || !acceptedExtensions[kind].split(',').includes(`.${extension}`) || file.size < 1 || file.size > 16 * 1024 * 1024) {
      setError('Select a supported provider file under 16 MB.'); return;
    }
    const controller = new AbortController(); working.current = controller;
    const generation = authGeneration(), current = () => !controller.signal.aborted && generation === authGeneration();
    const pdfPassword = String(fields.get('password') ?? '');
    const unlockField = event.currentTarget.elements.namedItem('password');
    if (unlockField instanceof HTMLInputElement) unlockField.value = '';
    setBusy(true); setError(''); setProofs([]); setPreview(null); setRowCount(0);
    try {
      const bytes = await file.arrayBuffer();
      if (!current()) return;
      const fileHash = await sha256(new Uint8Array(bytes));
      const text = extension === 'pdf' ? await (await import('./pdfStatement')).readMoneyPdfText(bytes, pdfPassword, controller.signal) : new TextDecoder().decode(bytes);
      if (!current()) return;
      const local = parseInvestmentImport(kind, text, { openingEmployeeMinor: parseRupees(formText(fields, 'employee')), openingEmployerMinor: parseRupees(formText(fields, 'employer')) });
      setProofs(local.proofs); setRowCount(local.rows);
      if (!local.valid || !local.payload) { setError('The document did not pass its proof checks.'); return; }
      let payload = local.payload;
      if (kind === 'cas') {
        const folios = payload.folios, ids = local.casFolioIds;
        if (!Array.isArray(folios) || !ids || ids.length !== folios.length) throw new Error('CAS folio identities are incomplete');
        const keyed = await Promise.all(folios.map(async (folio, index) => ({ ...folio,
          folioKey: await sha256(JSON.stringify(['lemma-cas-folio-v1', accountId, folio.isin, ids[index].trim().toUpperCase()])),
        })));
        payload = { ...payload, folios: keyed };
      }
      if (!current()) return;
      const result = await getMoneyApi().previewInvestmentImport({ kind, accountId, ...(settlement ? { cashAccountId: settlement } : {}),
        asOfOn, fileName: `${kind}.${extension}`, fileHash, payload });
      if (current()) { setPreview(result); setProofs(result.proofs); }
    } catch (failure) {
      if (!current()) return;
      if (failure instanceof Error && failure.message === 'This statement needs its PDF password.') { setPassword(true); setError(failure.message); }
      else setError('Could not verify this investment file. Check the selected format and the document details.');
    } finally { working.current = null; if (current()) setBusy(false); }
  }

  async function commit(operation: 'commit' | 'reject') {
    if (!preview || !online || (operation === 'commit' && (preview.status !== 'parsed' || !proofs.length || proofs.some(proof => !proof.ok)))) return;
    const result = await action.doCommand(makeMoneyCommand('invest_import_batches', operation, {}, preview.id, preview.version),
      { label: operation === 'commit' ? 'Investment import committed' : 'Investment import discarded' });
    if (result) {
      if (isFlagOn('v8Look')) void navigate('/money/invest', { replace: true });
      else setPreview({ ...preview, status: operation === 'commit' ? 'committed' : 'rejected' });
    }
  }

  return <div className="money-stack">
    {!preview && <form className="v7-card money-form" onSubmit={read}>
      <SelectField label="Document type" value={kind} disabled={busy} onChange={event => { setKind(event.target.value as InvestmentImportKind); setProofs([]); setError(''); setPassword(false); }}>
        {Object.entries(kindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectField>
      <SelectField key={kind} label="Investment account" name="accountId" defaultValue={accounts.length === 1 ? accounts[0].id : ''} required>
        <option value="">Choose account</option>{accounts.map(account => <option key={account.id} value={account.id}><PrivateText>{accountName(account)}</PrivateText></option>)}
      </SelectField>
      {!accounts.length && <MoneyLink to="/money/accounts/new" state={{ kind: kind === 'epf' ? 'epf' : 'investment' }}>Add {kind === 'epf' ? 'EPF account' : 'investment account'}</MoneyLink>}
      {kind === 'tradebook' && <SelectField label="Settlement cash account" name="cashAccountId" required><option value="">Choose account</option>{cash.map(account => <option key={account.id} value={account.id}><PrivateText>{accountName(account)}</PrivateText></option>)}</SelectField>}
      <MoneyDateChoices today={moneyViewDate(snapshot)} label="Valuation or statement date" name="asOfOn" required/>
      {kind === 'epf' && <div className="money-form-columns"><Field name="employee" label="Opening employee balance (₹)" inputMode="decimal" required/>
        <Field name="employer" label="Opening employer balance (₹)" inputMode="decimal" required/></div>}
      <Field label="Investment document" type="file" accept={acceptedExtensions[kind]} disabled={busy} onChange={event => { setFile(event.target.files?.[0] ?? null); setProofs([]); setError(''); setPassword(false); }}/>
      {file && <p className="money-meta"><PrivateText>{file.name}</PrivateText></p>}
      {password && <Field label="Document password" name="password" type="password" autoComplete="off" spellCheck={false} autoFocus/>}
      <p className="money-meta">{kindHelp[kind]}</p>
      {!online && <p className="money-meta">{isFlagOn('v8Look') ? 'Connect to review an investment import.' : 'Connect to preview an investment import.'}</p>}
      {error && <MoneyError>{error}</MoneyError>}
      <Button type="submit" variant="primary" loading={busy} disabled={!online || !file || !accounts.length}><FileUp size={17} aria-hidden="true"/> {isFlagOn('v8Look') ? 'Review import' : 'Preview import'}</Button>
    </form>}
    {preview && <div className="v7-card money-list"><MoneyRow title={kindLabels[preview.kind]} leading={<Landmark/>} meta={`${rowCount} ${rowCount === 1 ? 'record' : 'records'} · ${moneyDate(preview.createdAt)}`}/></div>}
    {!!proofs.length && <MoneySection title="Investment import proof"><ImportProofRows proofs={proofs}/></MoneySection>}
    {preview?.status === 'committed' && <p className="v7-card money-balanced">Committed <ProofEnd large/></p>}
    {preview && (preview.status === 'parsed' || preview.status === 'needs_review' || preview.status === 'failed') && <div className="v7-card money-stack">
      <p className="money-meta">Check the account and proof before saving. The original file and password stay on your device.</p>
      {action.error && <MoneyError>{action.error}</MoneyError>}
      <div className="money-actions"><Button disabled={action.busy || !online} onClick={() => void commit('reject')}>Discard import</Button>
        <Button variant="primary" loading={action.busy} disabled={!online || preview.status !== 'parsed' || !proofs.length || proofs.some(proof => !proof.ok)} onClick={() => void commit('commit')}>Commit investment import</Button></div>
    </div>}
    {(preview?.status === 'committed' || preview?.status === 'rejected') && <div className="money-actions"><MoneyLink to="/money/invest">See portfolio</MoneyLink>
      <Button onClick={() => { setPreview(null); setProofs([]); setFile(null); setPassword(false); }}>Import another file</Button></div>}
  </div>;
}
