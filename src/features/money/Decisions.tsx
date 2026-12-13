import { Check, ChevronRight, Hourglass, Package, Plus, Scale, Shield, Split, TriangleAlert, WalletCards } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { purchaseWhatIf } from '../../../supabase/functions/_shared/money/forecast';
import { authGeneration } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import { setMoneyCaptureText } from '../../data/money/capture';
import type { DecisionOutcome, EvaluateRequest, MoneySnapshot, ProofCard, ProofOption, WishlistItem } from '../../data/money/contract';
import { civilDate, makeMoneyCommand, moneyToday } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import { isNative } from '../../platform/native';
import { Button, Sheet } from '../../ui/v7/components';
import { Sheet as V8Sheet } from '../../ui/v8';
import { MoneyField as Field } from './MoneyField';
import { Disclosure } from '../../ui/v7/Disclosure';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, MoneyTabs, PrivateText, ShowAmounts, factText, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { formText, MoneyChoice, MoneyDateChoices, MoneyTaskAction, SelectField, shiftMoneyDay, TextareaField, useMoneyCaptureDraft } from './forms';
import { moneyClock, moneyDate, moneyViewDate, parseRupees } from './format';
import { ForecastCeiling } from './ForecastCeiling';
import { forecastDates } from './forecastPresentation';
import { TravelOptions } from './TravelOptions';
import { TravelCalendarAction } from './TravelCalendarAction';
import { TravelOutcomePanel } from './TravelOutcome';
import { SharedPurchaseImage } from './SharedPurchaseImage';
import { SavedDecisionOptions, useSavedDecisionOptions } from './SavedDecisionOptions';
import { detectDecisionKind, readDecisionQuestion } from './decisionQuestion';
import { Experiments } from './Experiments';
import { CheckPrice } from './PriceCheck';
import { DecisionVerdictBanner } from './DecisionVerdictBanner';
import { proofVerdict, wishlistVerdict } from './decisionVerdict';

const verdictLabels: Record<ProofCard['verdict'], string> = { buy: 'Buy', wait: 'Wait', skip: 'Skip', blocked: 'Protected limit', needs_input: 'Check one detail' };
type AskKind = EvaluateRequest['kind'];
const askSuggestions: { label: string; question: string; kind: AskKind }[] = [
  { label: 'Should I buy this?', question: 'Should I buy ₹450 gel pens?', kind: 'purchase' },
  { label: 'Cheapest meal nearby?', question: 'What’s the cheapest good meal nearby?', kind: 'meal' },
  { label: 'Cab or train?', question: 'Cab or train to campus today?', kind: 'transport' },
];
type DeadlineKind = 'hard' | 'soft' | 'flexible';
const mealChoices = [{ key: 'cook', label: 'Cook' }, { key: 'delivery', label: 'Delivery' }, { key: 'nearby', label: 'Eat nearby', optional: true }] as const;
const transportChoices = [{ key: 'train', label: 'Train' }, { key: 'cab', label: 'Cab' }] as const;
const outcomes: Record<DecisionOutcome['kind'], string> = { went_ahead: 'Went ahead', skipped: 'Skipped', changed_plan: 'Changed plans' };
const recognisedOutcome = (value: DecisionOutcome | null | undefined) =>
  value?.kind && Object.hasOwn(outcomes, value.kind) && /^\d{4}-\d{2}-\d{2}$/.test(value.on) ? value : null;

function HoldButton({ onComplete, busy }: { onComplete: () => void; busy: boolean }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holding, setHolding] = useState(false);
  function cancel() { if (timer.current !== null) clearTimeout(timer.current); timer.current = null; setHolding(false); }
  function start() {
    if (busy || timer.current !== null) return;
    setHolding(true);
    timer.current = setTimeout(() => { timer.current = null; setHolding(false); if (document.visibilityState === 'visible') onComplete(); }, 3_000);
  }
  useEffect(() => {
    const visibility = () => { if (document.visibilityState !== 'visible') cancel(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', cancel);
    return () => { if (timer.current !== null) clearTimeout(timer.current); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('blur', cancel); };
  }, []);
  return <button type="button" className="v7-button v7-secondary money-hold" data-v7-state="button" data-holding={holding || undefined} disabled={busy}
    aria-label="Buy anyway. Hold for three seconds" onPointerDown={event => { if (event.button === 0) start(); }} onPointerUp={cancel} onPointerCancel={cancel} onPointerLeave={cancel}
    onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); if (!event.repeat) start(); } }}
    onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); cancel(); } }} onBlur={cancel} onContextMenu={event => event.preventDefault()}>
    <span className="money-hold-fill" aria-hidden="true"/><span>Buy anyway · hold</span>
  </button>;
}

export function DecisionProof({ proof, snapshot, onChoose, onFewer, onReplacement, onEarlier, busy = false, error, showVerdict = true }: {
  proof: ProofCard; snapshot: MoneySnapshot; onChoose?: (option: ProofOption, overridden?: boolean) => void;
  onFewer?: (count: number) => void; onReplacement?: () => void; onEarlier?: (minute: number) => void; busy?: boolean; error?: string | null; showVerdict?: boolean;
}) {
  const { hidden, evidence, reveal } = useMoneyPrivacy();
  const v8 = isFlagOn('v8Look');
  const [question, setQuestion] = useState(false);
  const current = proof.status === 'evaluated' && Date.parse(proof.expiresAt) > Date.now() && proof.watermark === snapshot.watermark;
  const hard = proof.rules.some(rule => rule.hard && !rule.passed);
  const choice = proof.options.find(option => option.key === proof.chosenKey);
  const fewerQuestion = proof.questions[0];
  const options = proof.options.filter(option => option.feasible && (!hard || option.amountMinor === 0));
  const best = options.find(option => option.key === proof.verdict) ?? options[0];
  const alternatives = proof.kind === 'meal' || proof.kind === 'transport' ? proof.options.filter(option => option.key !== 'wait' && option.key !== 'skip') : [];
  const engine = proof.engine === 'advanced' ? 'Advanced' : proof.engine === 'simple' ? 'Simple' : 'Saved evidence';
  const purchase = v8 && proof.kind === 'purchase';
  const checkPrice = proof.kind === 'purchase' ? <CheckPrice key={proof.id} mode={snapshot.mode}/> : null;
  const safeLabel = (label: string) => label === 'Safe to spend' || label === 'Current spending limit';
  const safeFact = proof.facts.find(({ label }) => safeLabel(label))?.fact ?? (proof.watermark === snapshot.watermark ? snapshot.safeToSpend : null);
  const available = safeFact && safeFact.grade !== 'missing' && safeFact.grade !== 'stale' ? safeFact.value : null;
  const whatIf = purchase && available != null ? purchaseWhatIf({ safeToSpendMinor: available, amountMinor: proof.amountMinor }) : null;
  const given = proof.facts.filter(({ label }) => !purchase || !safeLabel(label)).map(({ label, fact }, index) => <MoneyRow key={`${label}-${index}`} leading={index === 0 ? <Package/> : index === 1 ? <WalletCards/> : <Shield/>}
    title={<PrivateText>{label}</PrivateText>} meta={<>{factText(fact, hidden)}{fact.note && <> · <PrivateText>{fact.note}</PrivateText></>}</>}
    trailing={<Grade grade={fact.grade} asOf={fact.asOf}/>} onClick={() => {
      if (hidden && (fact.unit === 'INR_minor' || fact.unit === undefined && typeof fact.value === 'number')) reveal();
      evidence({ label, fact });
    }}/>);
  return <article className="money-proof money-stack">
    {v8 ? <>
      {showVerdict && <DecisionVerdictBanner value={proofVerdict(proof)} priceSlot="decision" priceAction={checkPrice}/>}
      <h2 className="money-proof-headline"><PrivateText>{proof.title || proof.summary}</PrivateText></h2>
      {purchase && <dl className="money-verdict-amounts">
        <div><dt>Safe to spend</dt><dd><Amount minor={whatIf?.beforeMinor}/></dd></div>
        <div><dt>This price</dt><dd><Amount minor={-proof.amountMinor}/></dd></div>
        <div><dt>Left after</dt><dd><Amount minor={whatIf?.afterMinor}/></dd></div>
      </dl>}
    </> : <>
      <h2 className="money-proof-headline"><PrivateText>{proof.summary || proof.title}</PrivateText></h2>
      {proof.title && proof.title !== proof.summary && <p className="money-meta"><PrivateText>{proof.title}</PrivateText></p>}
      <div className="money-wrap money-proof-verdict"><span className="money-chip" data-tone={proof.verdict === 'blocked' ? 'blocked' : 'accent'}><Split aria-hidden="true"/>{verdictLabels[proof.verdict]}</span>
        <span className="money-meta">{hard ? 'Protected rule' : 'Advice'}{choice && <> · chose <PrivateText>{choice.label}</PrivateText></>}</span></div>
    </>}
    {!!given.length && <section className="money-proof-section"><h3>Given</h3><div className="money-list">{given.slice(0, 4)}</div>
      {given.length > 4 && <Disclosure label="Show all facts" mountWhenOpen><div className="money-list">{given.slice(4)}</div></Disclosure>}
    </section>}
    {!!proof.rules.length && <section className="money-proof-section"><h3>Your rules</h3><div className="money-list">
      {proof.rules.map(rule => <MoneyRow key={rule.label} leading={rule.hard ? <Shield/> : <Scale/>} title={<PrivateText>{rule.label}</PrivateText>}
        trailing={<span className="money-chip" data-tone={rule.passed ? 'good' : rule.hard ? 'blocked' : 'warning'}>{rule.passed ? <Check aria-hidden="true"/> : <TriangleAlert aria-hidden="true"/>}{rule.passed ? 'Holds' : rule.hard ? 'Blocks' : 'Applies'}</span>}/>)}</div>
    </section>}
    {alternatives.length > 0 && <section className="money-proof-section"><h3>Options checked</h3>{proof.kind === 'transport' ? <TravelOptions options={alternatives} busy={busy} onEarlier={current ? onEarlier : undefined}/> : <div className="money-list">
      {alternatives.map(option => <MoneyRow key={option.key} title={<PrivateText>{option.label}</PrivateText>}
        meta={<PrivateText>{option.reasons.join(' ') || 'Fits your constraints'}</PrivateText>}
        trailing={<><Amount minor={option.amountMinor}/><Grade grade="reported"/></>}/>)}
    </div>}</section>}
    {best && <p className="money-proof-therefore">{proof.chosenKey ? 'You chose ' : 'Therefore, '}<PrivateText>{proof.chosenKey ? choice?.label : best.label}</PrivateText>.</p>}
    {!!proof.assumptions.length && <div className="money-proof-assumptions">{proof.assumptions.map(assumption => <p key={assumption}><PrivateText>{assumption}</PrivateText></p>)}</div>}
    {current && fewerQuestion && onFewer && <>
      {!question ? <Button variant="ghost" onClick={() => setQuestion(true)}>I have fewer</Button>
        : <form className="money-form" onSubmit={event => {
          event.preventDefault(); const count = Number(new FormData(event.currentTarget).get('count'));
          if (Number.isSafeInteger(count) && count >= 0) { setQuestion(false); onFewer(count); }
        }}><Field name="count" label={fewerQuestion} type="number" min={0} max={10000} required autoFocus/>
          <Button type="submit" disabled={busy}>Check again</Button></form>}
    </>}
    {error && <MoneyError>{error}</MoneyError>}
    {current && onChoose && <div className="money-actions">
      {best && !(proof.verdict === 'wait' && best.key === 'buy') && <Button className="money-action-wide" variant="primary" loading={busy} onClick={() => onChoose(best)}>{best.key === 'wait' ? 'Wishlist and remind me' : best.label}</Button>}
      {proof.kind === 'purchase' && proof.verdict === 'wait' && onReplacement && <Button disabled={busy} onClick={onReplacement}>It’s a replacement</Button>}
      {options.filter(option => option.key !== best?.key).map(option => proof.verdict === 'wait' && option.key === 'buy'
        ? <HoldButton key={option.key} busy={busy} onComplete={() => onChoose(option, true)}/>
        : <Button key={option.key} disabled={busy} onClick={() => onChoose(option)}>{option.label}</Button>)}
    </div>}
    {!current && proof.status === 'evaluated' && <p className="money-meta">This proof has expired or the underlying figures have changed. Check again with the latest evidence.</p>}
    {(!v8 || !showVerdict) && checkPrice}
    <footer className="money-proof-footer"><Link className="money-action" to={`/money/d/${proof.id}`}><span>{engine} · {moneyDate(proof.asOf)} {moneyClock(proof.asOf)}</span><ChevronRight size={16} aria-hidden="true"/></Link></footer>
  </article>;
}

function AskContext({ snapshot }: { snapshot: MoneySnapshot }) {
  const { horizonOn } = forecastDates(snapshot);
  const safe = snapshot.safeToSpend?.grade !== 'missing' && snapshot.safeToSpend?.value != null ? snapshot.safeToSpend.value : null;
  const recent = [...snapshot.decisions].sort((a, b) => b.asOf.localeCompare(a.asOf)).slice(0, 3);
  return <>
    <section className="v7-card money-stack money-ask-context" aria-label="Money context">
      <h2 className="v7-card-title">Money context</h2>
      <div className="money-ask-context-figures">
        {safe == null ? <p className="money-meta">Safe-to-spend estimate unavailable</p> : <p><strong><ForecastCeiling minor={safe}/></strong> safe to spend{horizonOn && <> until <time dateTime={horizonOn}>{moneyDate(horizonOn)}</time></>}</p>}
        <p className="money-meta">Reserve <Amount minor={snapshot.settings.reserveMinor}/></p>
      </div>
    </section>
    {recent.length > 0 && <MoneySection title="Recent decisions"><div className="v7-card money-list">
      {recent.map(decision => <MoneyRow key={decision.id} leading={<span className="money-entry-icon"><Split/></span>}
        title={<PrivateText>{decision.title}</PrivateText>} meta={`${moneyDate(decision.asOf)} · ${verdictLabels[decision.verdict]}`} to={`/money/d/${decision.id}`}/>)}
    </div></MoneySection>}
  </>;
}

export function AskMoney({ snapshot }: { snapshot: MoneySnapshot }) {
  const { state } = useLocation();
  const navigate = useNavigate();
  const action = useMoneyAction();
  const reviewForm = useId();
  const captureDraft = useMoneyCaptureDraft('/money/ask');
  const initialQuestion = useRef(captureDraft || (typeof state?.text === 'string' ? state.text : ''));
  const [quick, setQuick] = useState(initialQuestion.current);
  const [draft, setDraft] = useState<ReturnType<typeof readDecisionQuestion> | null>(null);
  const [selection, setSelection] = useState<Partial<Record<'meal' | 'transport', string[]>>>({});
  const [manual, setManual] = useState<Partial<Record<'meal' | 'transport', boolean>>>({});
  const [deadlineKind, setDeadlineKind] = useState<DeadlineKind>('hard');
  const [proof, setProof] = useState<ProofCard | null>(null);
  const [request, setRequest] = useState<EvaluateRequest | null>(null);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const stageHeading = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState('');
  const [override, setOverride] = useState<ProofOption | null>(null);
  const kind = draft?.kind ?? 'purchase';
  const today = moneyToday(snapshot.settings.timeZone);
  const categories = snapshot.categories.filter(category => category.kind !== 'income');
  const supplyChoices = isFlagOn('moneySupplies') ? snapshot.supplies.filter(item => !item.archived) : [];
  const defaultItem = supplyChoices.find(item => quick.toLowerCase().includes(item.label.toLowerCase()));
  const savedKind = kind === 'purchase' ? undefined : kind;
  const saved = useSavedDecisionOptions(snapshot.mode, savedKind);
  const savedPending = Boolean(savedKind && saved.isPending && saved.isFetching);
  const availableIds = (saved.data ?? []).map(option => option.id);
  const selectedIds = savedKind ? (selection[savedKind] ?? availableIds.slice(0, 6)).filter(id => availableIds.includes(id)) : [];
  const manualOptions = !!savedKind && !savedPending && (!selectedIds.length || manual[savedKind] === true);
  const choices = kind === 'meal' ? mealChoices : transportChoices.map(choice => choice.key === 'train' && /\bmetro\b/i.test(quick) ? { ...choice, label: 'Metro' } : choice);
  const requiresBuffer = kind === 'transport' && deadlineKind === 'hard';
  const reviewing = draft !== null, answered = proof !== null;

  useEffect(() => {
    if (reviewing || answered) {
      window.scrollTo({ top: 0 });
      stageHeading.current?.focus({ preventScroll: true });
    }
  }, [reviewing, answered]);

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = quick.trim();
    if (!question) return;
    const suggested = askSuggestions.find(item => item.question === question)?.kind;
    const hint = state?.decisionKind;
    const originating = quick === initialQuestion.current && (hint === 'meal' || hint === 'transport' || hint === 'purchase') ? hint as AskKind : undefined;
    setDraft(readDecisionQuestion(question, originating ?? suggested ?? detectDecisionKind(question), categories, today));
    setError('');
  }

  async function evaluate(next: EvaluateRequest) {
    if (checkingRef.current) return;
    checkingRef.current = true;
    const generation = authGeneration();
    setChecking(true); setError(''); action.setError(null);
    try {
      const result = await getMoneyApi().evaluate(next);
      if (generation !== authGeneration()) return;
      setRequest(next); setProof(result); await action.refresh();
    } catch { if (generation === authGeneration()) setError('Lemma could not check this decision. Confirm the details and try again.'); }
    finally { checkingRef.current = false; setChecking(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || savedPending) return;
    const fields = new FormData(event.currentTarget);
    const amountMinor = kind === 'purchase' ? parseRupees(formText(fields, 'amountMinor')) : 0;
    const item = formText(fields, 'title') || (kind === 'meal' ? 'Meal options' : kind === 'transport' ? 'Travel options' : '');
    const store = kind === 'purchase' ? formText(fields, 'store') : '';
    const title = [item, store].filter(Boolean).join(' · ').slice(0, 200);
    if (!item || amountMinor == null || amountMinor < 0) { setError('Enter the decision and the price.'); return; }
    const minutes = (field: string) => { const value = formText(fields, field); return value ? Number(value) : NaN; };
    const clock = (field: string) => { const [hour, minute] = formText(fields, field).split(':').map(Number); return hour * 60 + minute; };
    const departureMinute = kind === 'transport' ? clock('departure') : undefined;
    let deadlineMinute = kind === 'transport' ? clock('deadline') : undefined;
    if (deadlineMinute !== undefined && departureMinute !== undefined && deadlineMinute < departureMinute) deadlineMinute += 1440;
    const availableText = formText(fields, 'minutesAvailable');
    const minutesAvailable = kind === 'meal' && availableText ? Number(availableText) : undefined;
    const options = !manualOptions ? undefined : choices.flatMap(choice => {
      const { key, label } = choice;
      const cost = formText(fields, key), duration = minutes(`${key}Minutes`);
      if ('optional' in choice && !cost && Number.isNaN(duration)) return [];
      return [{ key, label, amountMinor: parseRupees(cost) ?? -1, minutes: duration,
        ...(key === 'cook' ? { stockConfirmed: fields.get('stockConfirmed') === 'on' } : {}),
        ...(kind === 'transport' ? { departureMinute } : {}),
        ...(requiresBuffer ? { bufferMinutes: minutes(`${key}Buffer`) } : {}),
      }];
    });
    if (options?.some(option => option.amountMinor < 0 || !Number.isInteger(option.minutes) || option.minutes < 1 || option.minutes > 360) ||
      (minutesAvailable !== undefined && (!Number.isInteger(minutesAvailable) || minutesAvailable <= 0 || minutesAvailable > 1440)) ||
      (kind === 'transport' && (!Number.isInteger(departureMinute) || !Number.isInteger(deadlineMinute) || (deadlineMinute ?? 0) <= (departureMinute ?? 0)))) {
      setError('Enter the price and timing for each option.'); return;
    }
    if (requiresBuffer && options?.some(option => !Number.isInteger(option.bufferMinutes) || (option.bufferMinutes ?? 0) < 1 || (option.bufferMinutes ?? 0) > 240)) {
      setError('Enter a delay buffer from 1 to 240 minutes for each route.'); return;
    }
    const timing = kind === 'meal' ? { minutesAvailable } : kind === 'transport' ? { deadlineMinute, deadlineKind } : {};
    const neededOn = formText(fields, 'neededOn') || undefined;
    if (kind === 'transport' && (!neededOn || neededOn < today)) { setError('Choose today or a future day for the trip.'); return; }
    if (selectedIds.length + (options?.length ?? 0) > 6) { setError('Choose up to six saved and manual options in total.'); return; }
    void evaluate({ kind, title, amountMinor, options, ...timing, categoryId: formText(fields, 'categoryId') || undefined,
      supplyId: formText(fields, 'supplyId') || undefined, neededOn, replacement: fields.get('replacement') === 'on',
      ...(selectedIds.length ? { savedOptionIds: selectedIds, ...(kind === 'transport' ? { departureMinute } : {}) } : {}) });
  }
  async function choose(option: ProofOption, overrideReason?: string) {
    if (!proof) return;
    const saveWishlist = proof.kind === 'purchase' && option.key === 'wait';
    const result = await action.doCommand(makeMoneyCommand('money_decisions', 'choose', { chosenKey: option.key, ...(saveWishlist ? { saveWishlist } : {}), ...(overrideReason ? { overridden: true, overrideReason } : {}) }, proof.id, proof.version), { label: saveWishlist ? 'Added to wishlist' : 'Decision saved' });
    if (result) navigate(saveWishlist ? '/money/wishlist' : `/money/d/${proof.id}`, { replace: true });
  }

  return <div className="money-stack">
    {!proof && <SharedPurchaseImage/>}
    {proof ? <>
      <h2 className="v7-sr-only" ref={stageHeading} tabIndex={-1}>Lemma’s answer</h2>
      <div className="v7-card"><DecisionProof proof={proof} snapshot={snapshot} error={error || (override ? null : action.error)} busy={checking || action.busy} onChoose={(option, held) => {
        if (held) { action.setError(null); setOverride(option); } else void choose(option);
      }}
        onFewer={request ? count => void evaluate({ ...request, decisionId: proof.id, usableCount: count }) : undefined}
        onEarlier={request?.kind === 'transport' ? minute => void evaluate({ ...request, departureMinute: minute,
          options: request.options?.map(option => ({ ...option, departureMinute: minute })) }) : undefined}
        onReplacement={request ? () => void evaluate({ ...request, decisionId: proof.id, replacement: true }) : undefined}/></div>
      <Button variant="ghost" disabled={checking || action.busy} onClick={() => { setProof(null); setDraft(null); setQuick(''); setError(''); }}>Ask another question</Button>
      {override && <Sheet open title="Buy anyway?" onClose={() => { if (!action.busy) setOverride(null); }} className="money-sheet">
        <form className="money-form" onSubmit={event => { event.preventDefault(); const reason = formText(new FormData(event.currentTarget), 'reason'); if (reason) void choose(override, reason); }}>
          <Field name="reason" label="Why override your rule?" maxLength={600} required autoFocus/>
          {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Record override</Button>
        </form>
      </Sheet>}
    </> : draft ? <div className="money-form money-task-form" key={kind}>
      <form id={reviewForm} className="v7-card money-form" onSubmit={submit}>
        <h2 className="v7-card-title" ref={stageHeading} tabIndex={-1}>Review the details</h2>
        <p className="money-decision-question"><PrivateText>{quick.trim()}</PrivateText></p>
        <Field label={kind === 'purchase' ? 'Item' : kind === 'meal' ? 'Meal' : 'Trip'} name="title" required={kind === 'purchase'} maxLength={200}
          defaultValue={draft.title}/>
        {kind === 'purchase' && <><div className="money-form-columns">
          <Field label="Price (₹)" name="amountMinor" inputMode="decimal" defaultValue={draft.amount} required
            hint={draft.amount ? undefined : draft.ambiguousPrice ? 'What’s the total price?' : 'How much does it cost?'}/>
          <Field label="Store" name="store" maxLength={100} defaultValue={draft.store}/>
          <SelectField label="Category" name="categoryId" defaultValue={draft.categoryId}><option value="">Uncategorised</option>
            {categories.map(row => <option key={row.id} value={row.id}><PrivateText>{row.label}</PrivateText></option>)}</SelectField>
        </div>
          <details className="money-entry-optional"><summary>More details</summary>
            <div className="money-form">
              {supplyChoices.length > 0 && <SelectField label="Already tracked in Supplies" name="supplyId" defaultValue={defaultItem?.id ?? ''}><option value="">Choose a supply</option>
                {supplyChoices.map(item => <option key={item.id} value={item.id}><PrivateText>{item.label}</PrivateText></option>)}
              </SelectField>}
              <MoneyDateChoices label="Needed on" name="neededOn" today={today} value={draft.neededOn} optional
                onChange={neededOn => setDraft({ ...draft, neededOn })}/>
              <label className="money-check"><input type="checkbox" name="replacement"/> It’s a replacement</label>
            </div>
          </details>
        </>}
        {kind !== 'purchase' && <>
          {kind === 'meal' ? <Field label="Time available (minutes)" name="minutesAvailable" type="number" min={1} max={1440} optional defaultValue={draft.minutesAvailable}/>
            : <><MoneyDateChoices label="Travel date" name="neededOn" today={today} min={today} value={draft.neededOn} required
              onChange={neededOn => setDraft({ ...draft, neededOn })}/>
              <div className="money-form-columns"><Field label="Leave at" name="departure" type="time" required defaultValue={draft.departure}/>
                <Field label="Arrive by" name="deadline" type="time" required defaultValue={draft.arrival}/></div>
              <SelectField label="Arrival deadline" value={deadlineKind} onChange={event => setDeadlineKind(event.target.value as DeadlineKind)}>
                <option value="hard">Must arrive by this time</option><option value="soft">Prefer to arrive by this time</option><option value="flexible">Flexible</option>
              </SelectField>
            </>}
        </>}
      </form>
      {savedKind && <SavedDecisionOptions key={savedKind} kind={savedKind} snapshot={snapshot} read={saved} selected={selectedIds}
        onSelection={ids => setSelection(previous => ({ ...previous, [savedKind]: ids }))}/>}
      {savedPending && <p className="money-meta" role="status">Loading saved options…</p>}
      {savedKind && selectedIds.length > 0 && <label className="money-check"><input type="checkbox" checked={manualOptions}
        onChange={event => { const checked = event.target.checked; setManual(previous => ({ ...previous, [savedKind]: checked })); }}/> Add manual options</label>}
      {manualOptions && <div className="v7-card money-form">
        <h2 className="v7-card-title">{kind === 'meal' ? 'Meal options' : 'Travel quotes'}</h2>
        {kind === 'meal' && <label className="money-check"><input type="checkbox" name="stockConfirmed" form={reviewForm}/> I have enough ingredients to cook</label>}
        {kind === 'transport' && <p className="money-meta">{requiresBuffer ? 'Include extra time for delays when you have to arrive by the deadline.' : 'Enter a travel-time quote for each option.'}</p>}
        {choices.map(choice => {
          const { key, label } = choice, optional = 'optional' in choice;
          return <div key={key} className="money-form-columns">
            <Field form={reviewForm} label={`${label} cost (₹)`} name={key} inputMode="decimal" required={!optional} optional={optional}/>
            <Field form={reviewForm} name={`${key}Minutes`} label={`${label} time (minutes)`} type="number" min={1} max={360} required={!optional} optional={optional}/>
            {requiresBuffer && <Field form={reviewForm} name={`${key}Buffer`} label={`${label} delay buffer (minutes)`} type="number" min={1} max={240} required/>}
          </div>;
        })}
      </div>}
      <div className="v7-card money-actions">
        <Button variant="ghost" disabled={checking} onClick={() => { setDraft(null); setError(''); }}>Edit question</Button>
        <SelectField label="Decision type" value={kind} disabled={checking} onChange={event => {
          setDraft(readDecisionQuestion(quick.trim(), event.target.value as AskKind, categories, today)); setError('');
        }}><option value="purchase">Purchase</option><option value="meal">Meal</option><option value="transport">Travel</option></SelectField>
      </div>
      {error && <MoneyError>{error}</MoneyError>}
      <MoneyTaskAction><Button variant="primary" type="submit" form={reviewForm} loading={checking} disabled={savedPending}>Ask Lemma</Button></MoneyTaskAction>
    </div> : <form className="money-form money-task-form" onSubmit={confirm}>
      <div className="v7-card money-form">
        <TextareaField className="money-ask-note" label="What are you deciding?" name="question" placeholder="e.g. Should I buy ₹450 gel pens on Amazon?"
          maxLength={200} rows={3} value={quick} onChange={event => setQuick(event.target.value)} required/>
        <div className="money-choices" role="group" aria-label="Suggested questions">
          {askSuggestions.map(suggestion => <MoneyChoice key={suggestion.kind} onClick={() => setQuick(suggestion.question)}>{suggestion.label}</MoneyChoice>)}
        </div>
      </div>
      <AskContext snapshot={snapshot}/>
      <MoneyTaskAction><Button variant="primary" type="submit" disabled={!quick.trim()}>Ask Lemma</Button></MoneyTaskAction>
    </form>}
  </div>;
}

type DecisionSection = 'journal' | 'wishlist' | 'trials';
const sectionPaths = { journal: '/money/decisions', wishlist: '/money/wishlist', trials: '/money/experiments' };
const sectionTabs = [{ to: sectionPaths.journal, label: 'Journal' }, { to: sectionPaths.wishlist, label: 'Wishlist' }, { to: sectionPaths.trials, label: 'Spending trials' }];
const journalExamples = ['Should I buy ₹450 gel pens?', 'Cab or metro to campus today?', 'Can I afford a ₹3,000 trip on Sat?'];

function Journal({ snapshot }: { snapshot: MoneySnapshot }) {
  const decisions = [...snapshot.decisions].sort((a, b) => b.asOf.localeCompare(a.asOf));
  const v8 = isFlagOn('v8Look');
  const ask = <MoneyLink to="/money/ask" state={{ backTo: '/money/decisions' }} primary>Ask Lemma</MoneyLink>;
  if (!decisions.length) return <MoneyEmpty title="No decisions yet" action={<>
    <div className="money-decision-examples" aria-label="Try a question" role="group">
      {journalExamples.map(question => <Link className="money-choice" data-v7-state="chip" key={question} to="/money/ask"
        state={{ text: question, backTo: '/money/decisions' }}>{question}</Link>)}
    </div>
    {ask}
  </>}>Ask Lemma before you buy. Your question, Lemma’s answer and what you chose are saved here so you can look back.</MoneyEmpty>;
  return <div className="money-stack">
    <div className="v7-card money-list">{decisions.slice(0, 40).map(decision => {
      const row = <MoneyRow key={decision.id} leading={<Split/>} title={<PrivateText>{decision.title}</PrivateText>}
        meta={`${moneyDate(decision.asOf)}${v8 ? '' : ` · ${verdictLabels[decision.verdict]}`}${recognisedOutcome(decision.outcome) ? ' · ' + outcomes[decision.outcome!.kind] : decision.status === 'chosen' && decision.kind !== 'transport' ? ' · Outcome pending' : ''}`}
        to={`/money/d/${decision.id}`} trailing={<><Amount minor={decision.amountMinor}/><Grade grade={decision.grade} asOf={decision.asOf}/></>}/>;
      return v8 ? <div key={decision.id} className="money-verdict-item">{row}<DecisionVerdictBanner value={proofVerdict(decision)} compact priceSlot="decision"/></div> : row;
    })}</div>
    {ask}
  </div>;
}

export function Decisions({ snapshot, section = 'journal', chips = true }: { snapshot: MoneySnapshot; section?: DecisionSection; chips?: boolean }) {
  const v8 = isFlagOn('v8Look');
  const areaPage = v8 && !chips;
  const order: DecisionSection[] = [section, ...(['journal', 'wishlist', 'trials'] as const).filter(item => item !== section)];
  const sections = {
    journal: <MoneySection key="journal" title={areaPage ? "Decided" : "Journal"}><Journal snapshot={snapshot}/></MoneySection>,
    wishlist: <MoneySection key="wishlist" title={areaPage ? "Waiting to decide" : "Wishlist"}><Wishlist snapshot={snapshot}/></MoneySection>,
    trials: <MoneySection key="trials" title={areaPage ? "Trials running" : "Spending trials"}><Experiments snapshot={snapshot}/></MoneySection>,
  };
  return <div className="money-stack">
    {v8 && chips && <MoneyTabs label="Decisions" links={sectionTabs} current={sectionPaths[section]}/>}
    {areaPage ? [sections.wishlist, sections.trials, sections.journal] : sections[order[0]]}
    {!areaPage && isFlagOn('moneySupplies') && (!v8 || section === 'journal') && <MoneySection title="Shopping"><div className="v7-card money-list">
      <MoneyRow title="Shopping list" to="/money/supplies/list"/>
      <MoneyRow title="Track stock" to="/money/supplies"/>
    </div></MoneySection>}
    {!v8 && order.slice(1).map(item => sections[item])}
  </div>;
}

export function DecisionDetail({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const navigate = useNavigate();
  const action = useMoneyAction(), online = useOnline();
  const { hidden } = useMoneyPrivacy();
  const v8 = isFlagOn('v8Look');
  const [recording, setRecording] = useState(false);
  const [outcomeDate, setOutcomeDate] = useState('');
  const proof = snapshot.decisions.find(row => row.id === id || row.code === id);
  if (!proof) return <MoneyEmpty title="Decision unavailable" action={<MoneyLink to="/money/decisions">See decisions</MoneyLink>}/>;
  const handoff = isFlagOn('moneyExecute') && isNative() && snapshot.mode === 'live' && proof.kind === 'purchase' && proof.status === 'chosen' && proof.chosenKey === 'buy';
  const trip = proof.kind === 'transport' && proof.status === 'chosen' && proof.options.some(option => option.key === proof.chosenKey && option.travel);
  const outcome = recognisedOutcome(proof.outcome);
  const today = moneyToday(snapshot.settings.timeZone);
  const decisionOn = proof.asOf.slice(0, 10);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proof || proof.status !== 'chosen' || !online) return;
    const fields = new FormData(event.currentTarget);
    const kind = formText(fields, 'kind'), on = formText(fields, 'on');
    try {
      if (!Object.hasOwn(outcomes, kind) || civilDate(on) > today || on < decisionOn) throw new Error('Invalid outcome');
    } catch { action.setError('Choose an outcome and a date from this decision through today.'); return; }
    const noteText = formText(fields, 'noteText') || (hidden ? outcome?.noteText : '') || '';
    const receipt = await action.doCommand(makeMoneyCommand('money_decisions', 'record_outcome',
      { outcome: { kind, on, noteText } }, proof.id, proof.version), { label: 'Outcome recorded' });
    if (receipt) setRecording(false);
  }
  const check = <Button disabled={hidden} onClick={() => {
    setMoneyCaptureText(proof.kind === 'purchase' ? `₹${proof.amountMinor / 100} ${proof.title}` : proof.title);
    navigate('/money/ask', { state: { decisionKind: proof.kind, backTo: `/money/d/${proof.id}` } });
  }}>Check with today’s evidence</Button>;
  const handoffAction = handoff && <MoneyLink to={`/money/d/${proof.id}/pay`}>Prepare UPI handoff</MoneyLink>;
  return <div className="money-stack"><div className="v7-card"><DecisionProof proof={proof} snapshot={snapshot}/></div>
    {trip && <><TravelCalendarAction proof={proof} snapshot={snapshot}/>
      {(!outcome || outcome.kind === 'went_ahead') && <TravelOutcomePanel proof={proof} snapshot={snapshot}/>}
    </>}
    {proof.status === 'chosen' && <MoneySection title="Outcome"><div className="v7-card money-list">
      {outcome ? <MoneyRow title={outcomes[outcome.kind]} meta={<>{moneyDate(outcome.on)}{outcome.noteText && <> · <PrivateText>{outcome.noteText}</PrivateText></>}</>}
        trailing={<Grade grade="reported"/>}/> : !trip && <MoneyRow title="Outcome pending"/>}
      <Button disabled={!online} onClick={() => { action.setError(null); setOutcomeDate(outcome?.on ?? today); setRecording(true); }}>{outcome ? 'Edit outcome' : trip ? 'Record a skip or change' : 'Record outcome'}</Button>
    </div></MoneySection>}
    {v8 ? <MoneyTaskAction>{check}{handoffAction}</MoneyTaskAction> : <>{check}{handoffAction}</>}
    {recording && <Sheet open title="What happened?" onClose={() => { if (!action.busy) setRecording(false); }} className="money-sheet">
      <form className="money-form" onSubmit={save}>
        <SelectField label="Outcome" name="kind" defaultValue={outcome?.kind ?? ''} required><option value="">Choose outcome</option>
          {Object.entries(outcomes).filter(([key]) => !trip || key !== 'went_ahead' || outcome?.kind === key)
            .map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectField>
        <MoneyDateChoices name="on" label="Date" today={today} min={decisionOn} max={today} value={outcomeDate} onChange={setOutcomeDate} required/>
        <TextareaField key={String(hidden)} label="Note" name="noteText" maxLength={300} defaultValue={hidden ? '' : outcome?.noteText ?? ''}/>
        {hidden && outcome?.noteText && <ShowAmounts>Show current note</ShowAmounts>}
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <Button variant="primary" type="submit" loading={action.busy}>Save outcome</Button>
      </form>
    </Sheet>}
  </div>;
}

export function Wishlist({ snapshot }: { snapshot: MoneySnapshot }) {
  const navigate = useNavigate();
  const v8 = isFlagOn('v8Look');
  const WishlistSheet = v8 ? V8Sheet : Sheet;
  const sheetStyle = v8 ? {} : { className: 'money-sheet' };
  const [add, setAdd] = useState(false);
  const [reviewOn, setReviewOn] = useState('');
  const [active, setActive] = useState<WishlistItem | null>(null);
  const checkPrice = active ? <CheckPrice key={active.id} mode={snapshot.mode}/> : null;
  const action = useMoneyAction();
  const list = snapshot.wishlist.filter(row => row.status === 'waiting' || row.status === 'ready').sort((a, b) => a.checkOn.localeCompare(b.checkOn));
  const bought = snapshot.wishlist.filter(row => row.status === 'bought').length;
  const dropped = snapshot.wishlist.filter(row => row.status === 'dropped').length;
  const today = moneyViewDate(snapshot);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const title = formText(fields, 'title'), checkOn = formText(fields, 'checkOn'), amountMinor = parseRupees(formText(fields, 'amountMinor'));
    if (!title || !checkOn || amountMinor == null || amountMinor <= 0) { action.setError('Enter an item, price and review date.'); return; }
    const result = await action.doCommand(makeMoneyCommand('money_wishlist', 'add', { title, checkOn, amountMinor }), { label: 'Added to wishlist' });
    if (result) { setAdd(false); navigate('/money/wishlist', { replace: true }); }
  }
  async function mark(operation: 'mark_bought' | 'drop' | 'answer_check') {
    if (!active) return;
    const result = await action.doCommand(makeMoneyCommand('money_wishlist', operation, {}, active.id, active.version), { label: 'Wishlist updated' });
    if (result) setActive(null);
  }
  return <div className="money-stack"><div className="money-between"><Button onClick={() => { action.setError(null); setReviewOn(shiftMoneyDay(today, 3)); setAdd(true); }}><Plus size={18} aria-hidden="true"/> Add item</Button></div>
    {list.length ? <div className="v7-card money-list">{list.map(item => {
      const row = <MoneyRow key={item.id} leading={<Hourglass/>} title={<PrivateText>{item.title}</PrivateText>}
        meta={`Review ${moneyDate(item.checkOn)}`} trailing={<Amount minor={item.amountMinor}/>} onClick={() => { action.setError(null); setActive(item); }}/>;
      return v8 ? <div key={item.id} className="money-verdict-item">{row}<DecisionVerdictBanner value={wishlistVerdict(snapshot, item)} compact priceSlot="wishlist"/></div> : row;
    })}</div>
      : <MoneyEmpty title="Your wishlist is clear">Keep purchases here when you want time to think about them.</MoneyEmpty>}
    {(bought > 0 || dropped > 0) && <p className="money-meta">Bought after waiting {bought} · Dropped {dropped}</p>}
    {add && <WishlistSheet open title="Add to wishlist" onClose={() => { if (!action.busy) setAdd(false); }} {...sheetStyle}>
      <form className="money-form" onSubmit={save}><Field label="Item" name="title" maxLength={120} required autoFocus/>
        <Field label="Price (₹)" name="amountMinor" inputMode="decimal" required/>
        <MoneyDateChoices name="checkOn" label="Review on" today={today} value={reviewOn} onChange={setReviewOn} required/>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Add item and remind me</Button>
      </form>
    </WishlistSheet>}
    {active && <WishlistSheet open title={<PrivateText>{active.title}</PrivateText>} onClose={() => { if (!action.busy) setActive(null); }} {...sheetStyle}>
      <div className="money-stack">{v8 && <DecisionVerdictBanner value={wishlistVerdict(snapshot, active)} priceSlot="wishlist" priceAction={checkPrice}/>}
        <p><Amount minor={active.amountMinor}/> · Review {moneyDate(active.checkOn)}</p>{action.error && <MoneyError>{action.error}</MoneyError>}
        <Button variant="primary" onClick={() => { setMoneyCaptureText(`₹${active.amountMinor / 100} ${active.title}`); navigate('/money/ask', { state: { backTo: '/money/wishlist' } }); }}>Check again</Button>
        {!v8 && checkPrice}
        <div className="money-actions"><Button disabled={action.busy} onClick={() => void mark('mark_bought')}>Mark bought</Button><Button disabled={action.busy} variant="ghost" onClick={() => void mark('drop')}>Drop item</Button></div>
      </div>
    </WishlistSheet>}
  </div>;
}
