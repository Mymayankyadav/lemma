import {useEffect, useRef, useState} from 'react';
import {useNavigate} from 'react-router';
import type {MoneySnapshot} from '../../../data/money/contract';
import {checkImage, imageAllowed, keepImage, receiptAction, releaseScreenshot, saveImageReview,
  stageScreenshot, takeScreenshot, type Purpose, type Receipt, type Review} from '../../../data/money/evidence';
import {useRefreshMoney} from '../../../data/money/queries';
import {Button} from '../../../ui/v7/Controls';
import {MoneyEmpty, MoneyLink, ShowAmounts, useMoneyPrivacy} from '../components';
import {MoneyField as Field} from '../MoneyField';
import {SelectField} from '../forms';
import {moneyDate, moneyText} from '../format';
import {differenceLabel, empty, masked, referenceLabel, reviewFields, wallTime, type Fields} from './model';
import './review.css';

export function ScreenshotChoices({file, origin, restore, before}: {
  file:File; origin:string; restore:()=>void; before?:()=>void;
}) {
  const navigate=useNavigate();
  if (!imageAllowed(file)) return <p>Choose a JPEG, PNG or WebP image up to 12 MB.</p>;
  const open=(purpose:Purpose) => {
    const route=stageScreenshot(file,purpose,origin,restore);
    before?.();
    void navigate(route);
  };
  return <div className="money-stack">
    <Button size="large" onClick={()=>open('payment')}>Review a payment</Button>
    <Button size="large" onClick={()=>open('balance')}>Check a balance</Button>
  </div>;
}

function BalanceRows({recorded,observed,delta}: {recorded:number|null;observed:number;delta:number|null}) {
  return <div className="image-review-balance">
    <dl>{[['Recorded balance',recorded],['In screenshot',observed],...(delta===null ? [] : [['Difference',delta]])].map(([name,minor]) =>
      <div key={name}><dt>{name}</dt><dd>{moneyText(Number.isSafeInteger(minor)?Number(minor):null,
        {detail:Number(minor)%100!==0,signed:name==='Difference'})}</dd></div>)}</dl>
    <p>{differenceLabel(delta)}</p>
    {delta!==null && delta!==0 && <p>A payment may still be pending or a credit may have arrived later.</p>}
  </div>;
}

function Match({review}:{review:Review}) {
  const {match}=review.checked;
  return <div role="status" className="image-review-match">
    {match ? <>Looks like {masked(match.merchant || 'a payment')} {moneyText(match.amountMinor,{detail:match.amountMinor%100!==0})} on {moneyDate(match.on)}, already in Money.
      <MoneyLink to={'/money/spend/e/'+match.entryId}>Open the entry</MoneyLink></> : 'No matching entry found.'}
  </div>;
}

export function ImageReview({snapshot,purpose}:{snapshot:MoneySnapshot;purpose:Purpose}) {
  const [draft]=useState(()=>takeScreenshot(purpose));
  const [fields,setFields]=useState(empty);
  const [review,checked]=useState<Review>();
  const [receipt,saved]=useState<Receipt>();
  const [keep,retain]=useState(false);
  const [message,say]=useState('');
  const [busy,working]=useState(false);
  const lock=useRef(false);
  const mounted=useRef(true);
  const {hidden}=useMoneyPrivacy();
  const refresh=useRefreshMoney();
  const navigate=useNavigate();
  useEffect(()=>{ mounted.current=true; return ()=>{ mounted.current=false; }; },[]);
  if (!draft?.current()) return <MoneyEmpty title="Choose an image to review" action={<MoneyLink to="/money/receipt">Attach an image</MoneyLink>}/>;
  if (hidden) return <ShowAmounts>Show image details</ShowAmounts>;
  const payment=purpose==='payment';
  const zone=snapshot.settings.timeZone;
  const account=snapshot.accounts.find(a=>a.id===fields.account);
  const prepared=reviewFields(purpose,fields,account,zone);
  const note=review?.checked.state==='note';
  const link=review?.checked.state==='linked';
  const edit=(key:keyof Fields,value:string) => {
    checked(undefined);
    say('');
    setFields(previous=>({...previous,[key]:value}));
  };
  const current=()=>mounted.current && draft.current();
  const run=async (operation:()=>Promise<void>) => {
    if (lock.current || !current()) return;
    lock.current=true;
    working(true);
    say('');
    try { await operation(); }
    catch { if (current()) say('Could not confirm the change. Your draft is here. Check your connection and try again.'); }
    finally { lock.current=false; if (current()) working(false); }
  };
  const check=() => run(async ()=>{
    if (!prepared) return;
    const result=await checkImage(draft,prepared);
    if (current()) checked(result);
  });
  const store=() => run(async ()=>{
    if (!review) return;
    const row=await saveImageReview(draft,review);
    if (!current()) return;
    saved(row);
    void refresh();
    if ((keep || link) && !row.kept && !row.undone) {
      try {
        const linked=await keepImage(draft,review);
        if (current()) saved(linked);
      } catch { if (current()) say('The review is saved. The image could not be confirmed. Retry the image only.'); }
    }
  });
  const change=(action:'undo'|'forget')=>run(async ()=>{
    const next=await receiptAction(draft.current,draft.id,action);
    if (current()) { saved(next); void refresh(); }
  });
  const leave=(restore:boolean) => {
    if (draft.fromBar) {releaseScreenshot(draft);void navigate(-1);return;}
    if (restore) draft.restore();
    releaseScreenshot(draft);
    void navigate(restore ? draft.origin : draft.origin==='/money/share' ? '/money' : draft.origin,{replace:true});
  };
  if (receipt) return <section className="v7-card money-stack" aria-label="Review receipt">
    <h2 role="status">{receipt.undone?'Undone':receipt.reviewId?'Saved to To check':receipt.state==='note'?'Saved as a note':
      receipt.state==='linked'?'Matched to the existing entry':payment?'Expense saved':'Observation saved'}</h2>
    {!payment && <BalanceRows recorded={receipt.recordedMinor} observed={receipt.valueMinor} delta={receipt.differenceMinor}/>}
    {receipt.reviewId && !receipt.undone && <MoneyLink to="/money/to-review">To check</MoneyLink>}
    {receipt.entryId && !receipt.undone && <MoneyLink to={'/money/spend/e/'+receipt.entryId}>Open the entry</MoneyLink>}
    {!receipt.undone && <Button size="large" disabled={busy} onClick={()=>void change('undo')}>Undo</Button>}
    {receipt.kept && <Button size="large" disabled={busy} onClick={()=>void change('forget')}>Discard image only</Button>}
    {message && <p role="alert">{message}</p>}
    {!receipt.kept && !receipt.undone && (keep || link) && message && <Button disabled={busy} onClick={()=>void store()}>Retry image</Button>}
    <Button size="large" variant="primary" disabled={busy} onClick={()=>leave(false)}>Done</Button>
  </section>;

  return <section className="money-stack image-review">
    <div className="v7-card money-stack">
      <p className="money-meta">Money · Draft</p>
      <strong>{masked(draft.file.name)}</strong>
      <p>Lemma could not read this image. Enter the details or discard it.</p>
      {payment ? <p>{referenceLabel(fields.reference)}</p> : fields.kind && <p>
        {fields.kind==='ledger'?'Ledger balance':'Available balance'} · {fields.time.replace('T',' ')}</p>}
    </div>
    <fieldset className="v7-card money-form" disabled={busy}><legend>{payment?'Payment details':'Balance details'}</legend>
      <Field label={payment?'Amount':'In screenshot'} inputMode="decimal" value={fields.amount} onChange={e=>edit('amount',e.target.value)} required/>
      <SelectField label={payment?'From':'Account'} value={fields.account} onChange={e=>edit('account',e.target.value)} required>
        <option value="">Choose an account</option>{snapshot.accounts.filter(a=>!a.archived).map(a=>
          <option key={a.id} value={a.id}>{masked(a.label)}</option>)}
      </SelectField>
      <Field label="Date and time" type="datetime-local" step="any" value={fields.time} onChange={e=>edit('time',e.target.value)} required/>
      <p className="money-meta">{zone}</p>
      {payment ? <>
        <SelectField label="Category" value={fields.category} onChange={e=>edit('category',e.target.value)}>
          <option value="">Choose a category</option>{snapshot.categories.filter(c=>c.kind!=='income').map(c=>
            <option key={c.id} value={c.id}>{c.label}</option>)}
        </SelectField>
        <SelectField label="Status" value={fields.status} onChange={e=>edit('status',e.target.value)} required>
          <option value="">Check payment status</option><option value="successful">Successful</option>
          <option value="pending">Pending</option><option value="failed">Failed</option>
        </SelectField>
        <SelectField label="Direction" value={fields.direction} onChange={e=>edit('direction',e.target.value)} required>
          <option value="">Choose direction</option><option value="expense">Expense</option>
          <option value="transfer">Transfer</option><option value="refund">Refund</option>
        </SelectField>
        <Field label="Merchant" autoComplete="off" value={fields.merchant} maxLength={60}
          onChange={e=>edit('merchant',e.target.value)} optional/>
        {/[0-9]{3}|@|\//.test(fields.merchant) && <p>Use a merchant name without a payment ID or account number.</p>}
        <Field label="Payment reference" type="password" autoComplete="new-password" maxLength={64}
          value={fields.reference} onChange={e=>edit('reference',e.target.value)} optional/>
        <p className="money-meta">Leave a cropped reference blank. A partial reference cannot prove a match.</p>
      </> : <>
        <SelectField label="Balance type" value={fields.kind} onChange={e=>edit('kind',e.target.value)} required>
          <option value="">Choose the type in the image</option>
          <option value="ledger">Ledger balance</option><option value="available">Available balance</option>
        </SelectField>
        {account && <Button size="large" onClick={()=>edit('time',wallTime(account.asOf,zone))}>
          Use recorded time · {wallTime(account.asOf,zone).replace('T',' ')}</Button>}
      </>}
      <SelectField label="Currency" value={fields.currency} onChange={e=>edit('currency',e.target.value)} required>
        <option value="">Confirm the currency</option><option value="INR">INR · Indian rupee</option>
      </SelectField>
      {review && (payment ? <Match review={review}/> :
        <BalanceRows recorded={review.checked.recordedMinor} observed={review.request.valueMinor} delta={review.checked.differenceMinor}/>)}
      {!payment && <p className="image-review-note">Saving this observation leaves your income, spending and account balance unchanged.</p>}
      {note && <p>Only a successful expense can be saved as spending. A note leaves Money totals unchanged.</p>}
      {!link && <label className="image-review-keep"><input type="checkbox" checked={keep} onChange={e=>retain(e.target.checked)}/>
        Keep the image with this entry</label>}
      {message && <p role="alert">{message}</p>}
      {snapshot.mode!=='live' && <p>Sign in to check this image against your entries.</p>}
      <Button size="large" onClick={()=>leave(true)}>Back</Button>
      <Button size="large" onClick={()=>leave(false)}>Discard image</Button>
      <Button size="large" disabled={!prepared || snapshot.mode!=='live'} onClick={()=>void check()}>
        {review?'Check again':payment?'Check for a match':'Compare balances'}</Button>
      {(!review || note) && payment && <Button size="large" disabled>Save expense</Button>}
      {review && <Button size="large" variant="primary" disabled={!prepared} onClick={()=>void store()}>
        {note?'Keep as a note':link?'Link this image to it':payment?'Save expense':'Save observation'}</Button>}
    </fieldset>
  </section>;
}
