import { Check, ChevronRight, Hourglass, Package, Plus, Scale, Shield, Split, TriangleAlert, WalletCards } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { authGeneration } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import { parseMoneyCapture, setMoneyCaptureText } from '../../data/money/capture';
import type { DecisionOutcome, EvaluateRequest, MoneySnapshot, ProofCard, ProofOption, WishlistItem } from '../../data/money/contract';
import { civilDate, makeMoneyCommand, moneyToday } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import { isNative } from '../../platform/native';
import { Button, Field, Segmented, Sheet } from '../../ui/v7/components';
import { Disclosure } from '../../ui/v7/Disclosure';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, factText, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { formText, SelectField, TextareaField, useMoneyCaptureDraft } from './forms';
import { moneyClock, moneyDate, parseRupees } from './format';
import { TravelOptions } from './TravelOptions';
import { TravelCalendarAction } from './TravelCalendarAction';
import { TravelOutcomePanel } from './TravelOutcome';
import { SharedPurchaseImage } from './SharedPurchaseImage';
import { SavedDecisionOptions, useSavedDecisionOptions } from './SavedDecisionOptions';

const verdictLabels: Record<ProofCard['verdict'], string> = { buy: 'Buy', wait: 'Wait', skip: 'Skip', blocked: 'Protected limit', needs_input: 'Check one detail' };
const askKinds = { purchase: 'Should I buy…?', meal: 'What to eat?', transport: 'Cab or train?' } as const;
type AskKind = keyof typeof askKinds;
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

export function DecisionProof({ proof, snapshot, onChoose, onFewer, onReplacement, onEarlier, busy = false, error }: {
  proof: ProofCard; snapshot: MoneySnapshot; onChoose?: (option: ProofOption, overridden?: boolean) => void;
  onFewer?: (count: number) => void; onReplacement?: () => void; onEarlier?: (minute: number) => void; busy?: boolean; error?: string | null;
}) {
  const { hidden, evidence, reveal } = useMoneyPrivacy();
  const [question, setQuestion] = useState(false);
  const current = proof.status === 'evaluated' && Date.parse(proof.expiresAt) > Date.now() && proof.watermark === snapshot.watermark;
  const hard = proof.rules.some(rule => rule.hard && !rule.passed);
  const choice = proof.options.find(option => option.key === proof.chosenKey);
  const fewerQuestion = proof.questions[0];
  const options = proof.options.filter(option => option.feasible && (!hard || option.amountMinor === 0));
  const best = options.find(option => option.key === proof.verdict) ?? options[0];
  const alternatives = proof.kind === 'meal' || proof.kind === 'transport' ? proof.options.filter(option => option.key !== 'wait' && option.key !== 'skip') : [];
  const engine = proof.engine === 'advanced' ? 'Advanced' : proof.engine === 'simple' ? 'Simple' : 'Saved evidence';
  const given = proof.facts.map(({ label, fact }, index) => <MoneyRow key={`${label}-${index}`} leading={index === 0 ? <Package/> : index === 1 ? <WalletCards/> : <Shield/>}
    title={<PrivateText>{label}</PrivateText>} meta={<>{factText(fact, hidden)}{fact.note && <> · <PrivateText>{fact.note}</PrivateText></>}</>}
    trailing={<Grade grade={fact.grade} asOf={fact.asOf}/>} onClick={() => {
      if (hidden && (fact.unit === 'INR_minor' || fact.unit === undefined && typeof fact.value === 'number')) reveal();
      evidence({ label, fact });
    }}/>);
  return <article className="money-proof money-stack">
    <h2 className="money-proof-headline"><PrivateText>{proof.summary || proof.title}</PrivateText></h2>
    <div className="money-wrap money-proof-verdict"><span className="money-chip" data-tone={proof.verdict === 'blocked' ? 'blocked' : 'accent'}><Split aria-hidden="true"/>{verdictLabels[proof.verdict]}</span>
      <span className="money-meta">{hard ? 'Protected rule' : 'Advice'}{choice && <> · chose <PrivateText>{choice.label}</PrivateText></>}</span></div>
    {current && <ShowAmounts/>}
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
    <footer className="money-proof-footer"><Link className="money-action" to={`/money/d/${proof.id}`}><span>{engine} · {moneyDate(proof.asOf)} {moneyClock(proof.asOf)}</span><ChevronRight size={16} aria-hidden="true"/></Link></footer>
  </article>;
}

export function AskMoney({ snapshot, onClose }: { snapshot: MoneySnapshot; onClose: () => void }) {
  const { state } = useLocation();
  const navigate = useNavigate();
  const action = useMoneyAction();
  const captureDraft = useMoneyCaptureDraft('/money/ask');
  const [quick, setQuick] = useState(() => captureDraft || (typeof state?.text === 'string' ? state.text : ''));
  const [initialKind] = useState<AskKind>(() => state?.decisionKind === 'meal' || state?.decisionKind === 'transport' ? state.decisionKind : 'purchase');
  const [kind, setKind] = useState<AskKind>(initialKind);
  const [selection, setSelection] = useState<Partial<Record<'meal' | 'transport', string[]>>>({});
  const [manual, setManual] = useState<Partial<Record<'meal' | 'transport', boolean>>>({});
  const [deadlineKind, setDeadlineKind] = useState<DeadlineKind>('hard');
  const [proof, setProof] = useState<ProofCard | null>(null);
  const [request, setRequest] = useState<EvaluateRequest | null>(null);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const [error, setError] = useState('');
  const [override, setOverride] = useState<ProofOption | null>(null);
  const [fromText, setFromText] = useState(false);
  const parsed = parseMoneyCapture(quick, snapshot.accounts, snapshot.categories, snapshot.asOf.slice(0, 10));
  const supplyChoices = isFlagOn('moneySupplies') ? snapshot.supplies.filter(item => !item.archived) : [];
  const defaultItem = supplyChoices.find(item => quick.toLowerCase().includes(item.label.toLowerCase()));
  const amountFromText = parsed.amountMinor == null ? '' : String(Math.abs(parsed.amountMinor) / 100);
  const today = moneyToday(snapshot.settings.timeZone);
  const savedKind = kind === 'purchase' ? undefined : kind;
  const saved = useSavedDecisionOptions(snapshot.mode, savedKind);
  const availableIds = (saved.data ?? []).map(option => option.id);
  const selectedIds = savedKind ? (selection[savedKind] ?? availableIds.slice(0, 6)).filter(id => availableIds.includes(id)) : [];
  const manualOptions = !!savedKind && (!selectedIds.length || manual[savedKind] === true);
  const choices = kind === 'meal' ? mealChoices : transportChoices;
  const requiresBuffer = kind === 'transport' && deadlineKind === 'hard';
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
    const fields = new FormData(event.currentTarget);
    const amountMinor = kind === 'purchase' ? parseRupees(formText(fields, 'amountMinor')) : 0;
    const title = formText(fields, 'title') || (kind === 'meal' ? 'Meal options' : kind === 'transport' ? 'Travel options' : '');
    if (!title || amountMinor == null || amountMinor < 0) { setError('Enter the decision and the price.'); return; }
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
  return <Sheet open title={proof ? 'Decision proof' : 'Ask Lemma'} hideTitle={Boolean(proof)} onClose={() => { if (!checking && !action.busy) onClose(); }} className="money-sheet" historyEntry>
    {proof ? <>
      <DecisionProof proof={proof} snapshot={snapshot} error={error || (override ? null : action.error)} busy={checking || action.busy} onChoose={(option, held) => {
        if (held) { action.setError(null); setOverride(option); } else void choose(option);
      }}
        onFewer={request ? count => void evaluate({ ...request, decisionId: proof.id, usableCount: count }) : undefined}
        onEarlier={request?.kind === 'transport' ? minute => void evaluate({ ...request, departureMinute: minute,
          options: request.options?.map(option => ({ ...option, departureMinute: minute })) }) : undefined}
        onReplacement={request ? () => void evaluate({ ...request, decisionId: proof.id, replacement: true }) : undefined}/>
      <Button variant="ghost" disabled={checking || action.busy} onClick={() => setProof(null)}>Ask another question</Button>
      {override && <Sheet open title="Buy anyway?" onClose={() => { if (!action.busy) setOverride(null); }} className="money-sheet">
        <form className="money-form" onSubmit={event => { event.preventDefault(); const reason = formText(new FormData(event.currentTarget), 'reason'); if (reason) void choose(override, reason); }}>
          <Field name="reason" label="Why override your rule?" maxLength={600} required autoFocus/>
          {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Record override</Button>
        </form>
      </Sheet>}
    </> : <div className="money-form">
      <Segmented label="Question" options={Object.values(askKinds)} value={askKinds[kind]} onChange={value => setKind((Object.keys(askKinds) as AskKind[]).find(key => askKinds[key] === value) ?? 'purchase')}/>
      {kind === 'purchase' && <><Field label="Quick question" placeholder="₹450 gel pens, Amazon" maxLength={200} value={quick} onChange={event => setQuick(event.target.value)}/>
        <Button variant="ghost" disabled={!quick.trim()} onClick={() => setFromText(old => !old)}>Use these details</Button></>}
      {savedKind && <SavedDecisionOptions key={savedKind} kind={savedKind} snapshot={snapshot} read={saved} selected={selectedIds}
        onSelection={ids => setSelection(previous => ({ ...previous, [savedKind]: ids }))}/>}
      <form className="money-form" key={`${kind}-${fromText}`} onSubmit={submit}>
        <Field label={kind === 'purchase' ? 'Item' : kind === 'meal' ? 'Meal' : 'Trip'} name="title" required={kind === 'purchase'} maxLength={200}
          defaultValue={kind === 'purchase' ? parsed.noteText : kind === initialKind ? quick : ''} placeholder={kind === 'meal' ? 'Dinner' : kind === 'transport' ? 'Trip to campus' : 'Gel pens'}/>
        {kind === 'purchase' ? <><SharedPurchaseImage/>
          <div className="money-form-columns"><Field label="Price (₹)" name="amountMinor" inputMode="decimal" defaultValue={amountFromText} required/>
            <SelectField label="Category" name="categoryId" defaultValue={parsed.categoryId ?? ''}><option value="">Choose later</option>{snapshot.categories.map(row => <option key={row.id} value={row.id}><PrivateText>{row.label}</PrivateText></option>)}</SelectField></div>
          {supplyChoices.length > 0 && <SelectField label="Already tracked in Supplies" name="supplyId" defaultValue={defaultItem?.id ?? ''}><option value="">Choose a supply</option>
            {supplyChoices.map(item => <option key={item.id} value={item.id}><PrivateText>{item.label}</PrivateText></option>)}
          </SelectField>}
          <Field label="Needed on" type="date" name="neededOn" optional/>
          <label className="money-check"><input type="checkbox" name="replacement"/> It’s a replacement</label>
        </> : <>
          {savedKind && selectedIds.length > 0 && <label className="money-check"><input type="checkbox" checked={manualOptions}
            onChange={event => { const checked = event.target.checked; setManual(previous => ({ ...previous, [savedKind]: checked })); }}/> Add manual options</label>}
          {kind === 'meal' ? <><Field label="Time available (minutes)" name="minutesAvailable" type="number" min={1} max={1440} optional/>
            {manualOptions && <label className="money-check"><input type="checkbox" name="stockConfirmed"/> I have enough ingredients to cook</label>}</>
            : <><Field label="Travel date" name="neededOn" type="date" min={today} defaultValue={today} required/>
              <div className="money-form-columns"><Field label="Leave at" name="departure" type="time" required/><Field label="Arrive by" name="deadline" type="time" required/></div>
              <SelectField label="Arrival deadline" value={deadlineKind} onChange={event => setDeadlineKind(event.target.value as DeadlineKind)}>
                <option value="hard">Must arrive by this time</option><option value="soft">Prefer to arrive by this time</option><option value="flexible">Flexible</option>
              </SelectField>
              {manualOptions && <p className="money-meta">{requiresBuffer ? 'Include extra time for delays when you have to arrive by the deadline.' : 'Enter a travel-time quote for each option.'}</p>}</>}
          {manualOptions && choices.map(choice => {
            const { key, label } = choice, optional = 'optional' in choice;
            return <div key={key} className="money-form-columns">
              <Field label={`${label} cost (₹)`} name={key} inputMode="decimal" required={!optional} optional={optional}/>
              <Field name={`${key}Minutes`} label={`${label} time (minutes)`} type="number" min={1} max={360} required={!optional} optional={optional}/>
              {requiresBuffer && <Field name={`${key}Buffer`} label={`${label} delay buffer (minutes)`} type="number" min={1} max={240} required/>}
            </div>;
          })}</>}
        {error && <MoneyError>{error}</MoneyError>}
        <Button variant="primary" type="submit" loading={checking}>Check</Button>
      </form>
    </div>}
  </Sheet>;
}

export function Decisions({ snapshot }: { snapshot: MoneySnapshot }) {
  const decisions = [...snapshot.decisions].sort((a, b) => b.asOf.localeCompare(a.asOf));
  return <div className="money-stack"><div className="money-between"><ShowAmounts/><MoneyLink to="/money/ask" primary>Ask Lemma</MoneyLink></div>
    {decisions.length ? <MoneySection title="Journal"><div className="v7-card money-list">{decisions.slice(0, 40).map(decision => <MoneyRow key={decision.id} leading={<Split/>}
      title={<PrivateText>{decision.title}</PrivateText>} meta={`${moneyDate(decision.asOf)} · ${verdictLabels[decision.verdict]}${recognisedOutcome(decision.outcome) ? ' · ' + outcomes[decision.outcome!.kind] : decision.status === 'chosen' && decision.kind !== 'transport' ? ' · Outcome pending' : ''}`} to={`/money/d/${decision.id}`}
      trailing={<><Amount minor={decision.amountMinor}/><Grade grade={decision.grade} asOf={decision.asOf}/></>}/>)}</div></MoneySection>
      : <MoneyEmpty title="No decisions yet">Ask about a purchase, a meal or a trip to save its proof here.</MoneyEmpty>}
  </div>;
}

export function DecisionDetail({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const navigate = useNavigate();
  const action = useMoneyAction(), online = useOnline();
  const { hidden } = useMoneyPrivacy();
  const [recording, setRecording] = useState(false);
  const proof = snapshot.decisions.find(row => row.id === id || row.code === id);
  if (!proof) return <MoneyEmpty title="Decision unavailable" action={<MoneyLink to="/money/decisions">See decisions</MoneyLink>}/>;
  const handoff = isFlagOn('moneyExecute') && isNative() && snapshot.mode === 'live' && proof.kind === 'purchase' && proof.status === 'chosen' && proof.chosenKey === 'buy';
  const trip = proof.kind === 'transport' && proof.status === 'chosen' && proof.options.some(option => option.key === proof.chosenKey && option.travel);
  const outcome = recognisedOutcome(proof.outcome);
  const today = moneyToday(snapshot.settings.timeZone);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proof || proof.status !== 'chosen' || !online) return;
    const fields = new FormData(event.currentTarget);
    const kind = formText(fields, 'kind'), on = formText(fields, 'on');
    try {
      if (!Object.hasOwn(outcomes, kind) || civilDate(on) > today || on < proof.asOf.slice(0, 10)) throw new Error('Invalid outcome');
    } catch { action.setError('Choose an outcome and a date from this decision through today.'); return; }
    const noteText = formText(fields, 'noteText') || (hidden ? outcome?.noteText : '') || '';
    const receipt = await action.doCommand(makeMoneyCommand('money_decisions', 'record_outcome',
      { outcome: { kind, on, noteText } }, proof.id, proof.version), { label: 'Outcome recorded' });
    if (receipt) setRecording(false);
  }
  return <div className="money-stack"><ShowAmounts/><div className="v7-card"><DecisionProof proof={proof} snapshot={snapshot}/></div>
    {trip && <><TravelCalendarAction proof={proof} snapshot={snapshot}/>
      {(!outcome || outcome.kind === 'went_ahead') && <TravelOutcomePanel proof={proof} snapshot={snapshot}/>}
    </>}
    {proof.status === 'chosen' && <MoneySection title="Outcome"><div className="v7-card money-list">
      {outcome ? <MoneyRow title={outcomes[outcome.kind]} meta={<>{moneyDate(outcome.on)}{outcome.noteText && <> · <PrivateText>{outcome.noteText}</PrivateText></>}</>}
        trailing={<Grade grade="reported"/>}/> : !trip && <MoneyRow title="Outcome pending"/>}
      <Button disabled={!online} onClick={() => { action.setError(null); setRecording(true); }}>{outcome ? 'Edit outcome' : trip ? 'Record a skip or change' : 'Record outcome'}</Button>
    </div></MoneySection>}
    <Button disabled={hidden} onClick={() => {
      setMoneyCaptureText(proof.kind === 'purchase' ? `₹${proof.amountMinor / 100} ${proof.title}` : proof.title);
      navigate('/money/ask', { state: { decisionKind: proof.kind } });
    }}>Check with today’s evidence</Button>
    {handoff && <MoneyLink to={`/money/d/${proof.id}/pay`}>Prepare UPI handoff</MoneyLink>}
    {recording && <Sheet open title="What happened?" onClose={() => { if (!action.busy) setRecording(false); }} className="money-sheet">
      <form className="money-form" onSubmit={save}>
        <SelectField label="Outcome" name="kind" defaultValue={outcome?.kind ?? ''} required><option value="">Choose outcome</option>
          {Object.entries(outcomes).filter(([key]) => !trip || key !== 'went_ahead' || outcome?.kind === key)
            .map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectField>
        <Field name="on" label="Date" type="date" min={proof.asOf.slice(0, 10)} max={today} defaultValue={outcome?.on ?? today} required/>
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
  const [add, setAdd] = useState(false);
  const [active, setActive] = useState<WishlistItem | null>(null);
  const action = useMoneyAction();
  const list = snapshot.wishlist.filter(row => row.status === 'waiting' || row.status === 'ready').sort((a, b) => a.checkOn.localeCompare(b.checkOn));
  const bought = snapshot.wishlist.filter(row => row.status === 'bought').length;
  const dropped = snapshot.wishlist.filter(row => row.status === 'dropped').length;
  const date = new Date(Date.parse(`${snapshot.asOf.slice(0, 10)}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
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
  return <div className="money-stack"><div className="money-between"><ShowAmounts/><Button onClick={() => { action.setError(null); setAdd(true); }}><Plus size={18} aria-hidden="true"/> Add item</Button></div>
    {list.length ? <div className="v7-card money-list">{list.map(item => <MoneyRow key={item.id} leading={<Hourglass/>} title={<PrivateText>{item.title}</PrivateText>}
      meta={`Review ${moneyDate(item.checkOn)}`} trailing={<Amount minor={item.amountMinor}/>} onClick={() => { action.setError(null); setActive(item); }}/>)}</div>
      : <MoneyEmpty title="Your wishlist is clear">Keep purchases here when you want time to think about them.</MoneyEmpty>}
    {(bought > 0 || dropped > 0) && <p className="money-meta">Bought after waiting {bought} · Dropped {dropped}</p>}
    {add && <Sheet open title="Add to wishlist" onClose={() => { if (!action.busy) setAdd(false); }} className="money-sheet">
      <form className="money-form" onSubmit={save}><Field label="Item" name="title" maxLength={120} required autoFocus/>
        <div className="money-form-columns"><Field label="Price (₹)" name="amountMinor" inputMode="decimal" required/>
          <Field label="Review on" name="checkOn" type="date" defaultValue={date} required/></div>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Add item and remind me</Button>
      </form>
    </Sheet>}
    {active && <Sheet open title={<PrivateText>{active.title}</PrivateText>} onClose={() => { if (!action.busy) setActive(null); }} className="money-sheet">
      <div className="money-stack"><p><Amount minor={active.amountMinor}/> · Review {moneyDate(active.checkOn)}</p>{action.error && <MoneyError>{action.error}</MoneyError>}
        <Button variant="primary" onClick={() => { setMoneyCaptureText(`₹${active.amountMinor / 100} ${active.title}`); navigate('/money/ask'); }}>Check again</Button>
        <div className="money-actions"><Button disabled={action.busy} onClick={() => void mark('mark_bought')}>Mark bought</Button><Button disabled={action.busy} variant="ghost" onClick={() => void mark('drop')}>Drop item</Button></div>
      </div>
    </Sheet>}
  </div>;
}
