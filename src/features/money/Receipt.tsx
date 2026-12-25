import { Check, Plus, Receipt as ReceiptIcon, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { isFlagOn } from '../../flags';
import { authGeneration } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneySnapshot } from '../../data/money/contract';
import type { ReceiptInput, ReceiptLineInput, ReceiptPreview } from '../../data/money/receipt';
import { makeMoneyCommand } from '../../data/money/value';
import { Button } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, Grade, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { MoneyDateChoices, formText, SelectField } from './forms';
import { moneyViewDate, moneyDate, parseRupees } from './format';
import { evidenceOn } from '../../data/money/evidence';
import { ScreenshotChoices } from './evidence/Review';
import { setMoneyImportFile, useMoneyImportFile } from './importFile';

const imageType = /^(?:image\/(?:jpe?g|png|webp))$/;
const maxBytes = 12 * 1024 * 1024;
async function receiptHash(data: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function Receipt({ snapshot, useSupplies }: { snapshot: MoneySnapshot; useSupplies: boolean }) {
  const { state } = useLocation();
  const navigate = useNavigate();
  const initialEntry = typeof state?.entryId === 'string' ? snapshot.entries.find(entry => entry.id === state.entryId && entry.status === 'posted' && entry.kind === 'expense') : undefined;
  const sharedFile = useMoneyImportFile('/money/receipt');
  const [image, setImage] = useState<File | null>(() => sharedFile && imageType.test(sharedFile.type) && sharedFile.size <= maxBytes ? sharedFile : null);
  const [imageUrl, setImageUrl] = useState('');
  const [rows, setRows] = useState([1]);
  const [preview, setPreview] = useState<ReceiptPreview | null>(null);
  const [entryId, setEntryId] = useState(initialEntry?.id ?? '');
  const [saveStock, setSaveStock] = useState(false);
  const [busy, setBusy] = useState(false), working = useRef(false);
  const [error, setError] = useState('');
  const nextLine = useRef(2), live = useRef(true);
  const action = useMoneyAction(), online = useOnline();
  const { hidden } = useMoneyPrivacy();
  const supplies = useSupplies ? snapshot.supplies.filter(row => !row.archived) : [];
  const today = moneyViewDate(snapshot);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (!image) { setImageUrl(''); return; }
    const url = URL.createObjectURL(image); setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  async function prove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working.current || !online) return;
    const fields = new FormData(event.currentTarget);
    const totalMinor = parseRupees(formText(fields, 'total')), taxMinor = parseRupees(formText(fields, 'tax') || '0'), discountMinor = parseRupees(formText(fields, 'discount') || '0');
    const issuedOn = formText(fields, 'issuedOn'), merchantText = formText(fields, 'merchant');
    const lines: ReceiptLineInput[] = [];
    const generation = authGeneration(), current = () => live.current && generation === authGeneration();
    if (!merchantText || !issuedOn || issuedOn > today || totalMinor == null || totalMinor <= 0 || taxMinor == null || taxMinor < 0 || discountMinor == null || discountMinor < 0) {
      setError('Enter the receipt date, merchant and valid totals.'); return;
    }
    for (const index of rows) {
      const nameText = formText(fields, `line-${index}`), amount = parseRupees(formText(fields, `amount-${index}`));
      const quantity = formText(fields, `quantity-${index}`), unitText = formText(fields, `unit-${index}`);
      const supply = supplies.find(item => item.id === formText(fields, `supply-${index}`));
      if (!nameText || amount == null || amount < 0 || !/^\d{1,14}(?:\.\d{1,10})?$/.test(quantity) || Number(quantity) <= 0) {
        setError('Each receipt line needs a name, amount and positive quantity.'); return;
      }
      lines.push({ nameText, lineMinor: amount, quantity, unit: supply?.unit ?? (unitText || 'piece'), ...(supply ? { supplyItemId: supply.id } : {}) });
    }
    const record: Omit<ReceiptInput, 'fileHash'> = { issuedOn, merchantText, totalMinor, taxMinor, discountMinor, lines };
    working.current = true; setBusy(true); setError('');
    try {
      const contents = image ? await image.arrayBuffer() : new TextEncoder().encode(JSON.stringify(record));
      const fileHash = await receiptHash(contents);
      if (!current()) return;
      const result = await getMoneyApi().previewReceipt({ ...record, fileHash });
      if (current()) { setPreview(result); if (result.entryId) setEntryId(result.entryId); }
    } catch { if (current()) setError('Could not check the receipt. Verify the values and try again.'); }
    finally { working.current = false; if (current()) setBusy(false); }
  }

  async function resolve(operation: 'commit' | 'reject') {
    if (!preview || !online || (operation === 'commit' && (preview.status !== 'parsed' || !preview.proofs.length || preview.proofs.some(proof => !proof.passed)))) return;
    const result = await action.doCommand(makeMoneyCommand('money_receipts', operation, operation === 'commit'
      ? { ...(entryId ? { entryId } : {}), ...(saveStock && useSupplies ? { observeSupplies: true } : {}) } : {}, preview.id, preview.version),
      { label: operation === 'commit' ? 'Receipt saved' : 'Receipt discarded' });
    if (result) {
      setImage(null);
      if (isFlagOn('v8Look')) void navigate(entryId && operation === 'commit' ? `/money/spend/e/${entryId}` : '/money/spend', { replace: true });
      else setPreview({ ...preview, status: operation === 'commit' ? 'committed' : 'rejected', entryId: entryId || null });
    }
  }

  const matching = preview ? snapshot.entries.filter(entry => entry.kind === 'expense' && entry.status === 'posted' && entry.amountMinor === -preview.totalMinor &&
    Math.abs(Date.parse(entry.valueOn) - Date.parse(preview.issuedOn)) <= 3 * 86_400_000) : [];
  return <div className="money-stack">
    {!preview && image && evidenceOn() && <ScreenshotChoices file={image} origin="/money/receipt"
      restore={() => setMoneyImportFile(image,'/money/receipt')}/>}
    {!preview && <form className="v7-card money-form" onSubmit={prove}>
      <Field label="Receipt photo" type="file" accept="image/jpeg,image/png,image/webp" optional onChange={event => {
        const file = event.target.files?.[0];
        if (file && (!imageType.test(file.type) || file.size > maxBytes)) { setImage(null); setError('Choose a JPEG, PNG or WebP image under 12 MB.'); }
        else { setImage(file ?? null); setError(''); }
      }}/>
      {imageUrl && (!hidden || !evidenceOn()) && <img className="money-receipt-image" src={imageUrl} alt="Receipt photo selected for this entry"/>}
      <div className="money-form-columns"><Field name="merchant" label="Merchant" maxLength={120} defaultValue={initialEntry && !hidden ? initialEntry.merchantText : ''} required/>
        <MoneyDateChoices today={today} name="issuedOn" label="Receipt date" max={today} defaultValue={initialEntry?.valueOn ?? today} required/></div>
      <fieldset className="money-form"><legend>Receipt lines</legend>{rows.map((id, index) => <div key={id} className="money-form money-receipt-line">
        <Field label={`Item ${index + 1}`} name={`line-${id}`} maxLength={120} required/>
        <div className="money-form-columns"><Field label="Line amount (₹)" name={`amount-${id}`} inputMode="decimal" required/>
          <Field label="Quantity" name={`quantity-${id}`} type="number" min="0.0000000001" step="any" defaultValue="1" required/>
          <Field label="Unit" name={`unit-${id}`} maxLength={24} placeholder="e.g. piece" optional/></div>
        {supplies.length > 0 && <SelectField label="Add to a tracked supply" name={`supply-${id}`}><option value="">Keep as receipt detail</option>{supplies.map(item => <option key={item.id} value={item.id}><PrivateText>{`${item.label} (${item.unit})`}</PrivateText></option>)}</SelectField>}
        {rows.length > 1 && <Button variant="ghost" onClick={() => setRows(old => old.filter(row => row !== id))}>Remove item {index + 1}</Button>}
      </div>)}</fieldset>
      <Button onClick={() => { const id = nextLine.current++; setRows(old => [...old, id]); }} disabled={rows.length >= 80}><Plus size={16} aria-hidden="true"/> Add line</Button>
      <div className="money-form-columns"><Field name="tax" label="Tax (₹)" inputMode="decimal" optional/><Field name="discount" label="Discount (₹)" inputMode="decimal" optional/>
        <Field name="total" label="Receipt total (₹)" inputMode="decimal" defaultValue={initialEntry && !hidden ? String(Math.abs(initialEntry.amountMinor) / 100) : ''} required/></div>
      {error && <MoneyError>{error}</MoneyError>}
      {!online && <p className="money-meta">Connect to verify and attach a receipt.</p>}
      <Button type="submit" variant="primary" loading={busy} disabled={!online}>Verify receipt</Button>
    </form>}
    {preview && <><div className="money-between"><p className="money-meta">{preview.status === 'committed' ? 'Saved' : preview.status === 'rejected' ? 'Discarded' : 'Receipt review'}</p><ShowAmounts/></div>
      <div className="v7-card money-list"><MoneyRow leading={<ReceiptIcon/>} title={<PrivateText>{preview.merchantText}</PrivateText>} meta={moneyDate(preview.issuedOn)} trailing={<><Amount minor={preview.totalMinor} detail/><Grade grade={preview.grade}/></>}/></div>
      <MoneySection title="Proof"><div className="v7-card money-list">{preview.proofs.map((proof, index) => <MoneyRow key={`${proof.key}-${index}`} title={<PrivateText>{proof.label}</PrivateText>}
        meta={<PrivateText>{proof.detail}</PrivateText>} leading={proof.passed ? <Check/> : <TriangleAlert/>} trailing={<span className="money-chip" data-tone={proof.passed ? 'good' : 'warning'}>{proof.passed ? 'Pass' : 'Check'}</span>}/>)}</div></MoneySection>
      <MoneySection title="Lines"><div className="v7-card money-list">{preview.lines.slice(0, 24).map((line, index) => <MoneyRow key={line.id ?? index} title={<PrivateText>{line.nameText}</PrivateText>}
        meta={line.supplyItemId ? `Linked to ${supplies.find(item => item.id === line.supplyItemId)?.label ?? 'a supply'}` : undefined} trailing={<Amount minor={line.lineMinor} detail/>}/>)}</div></MoneySection>
      {(preview.status === 'parsed' || preview.status === 'failed') && <div className="v7-card money-form">
        <SelectField label="Attach to a purchase" value={entryId} onChange={event => setEntryId(event.target.value)}>
          <option value="">Save receipt by itself</option>{matching.map(entry => <option key={entry.id} value={entry.id}><PrivateText>{`${moneyDate(entry.valueOn)} · ${entry.merchantText || 'Purchase'}`}</PrivateText></option>)}
        </SelectField>
        {useSupplies && preview.lines.some(line => line.supplyItemId) && <label className="money-check"><input type="checkbox" checked={saveStock} onChange={event => setSaveStock(event.target.checked)}/> Add the linked quantities to stock</label>}
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button disabled={action.busy || !online} onClick={() => void resolve('reject')}>Discard receipt</Button>
          <Button variant="primary" loading={action.busy} disabled={!online || preview.status !== 'parsed' || !preview.proofs.length || preview.proofs.some(proof => !proof.passed) || !!entryId && !matching.some(entry => entry.id === entryId)} onClick={() => void resolve('commit')}>Save receipt</Button></div>
      </div>}
      {(preview.status === 'committed' || preview.status === 'rejected') && <MoneyLink to={preview.entryId && preview.status === 'committed' ? `/money/spend/e/${preview.entryId}` : '/money/spend'}>Back to ledger</MoneyLink>}
    </>}
  </div>;
}
