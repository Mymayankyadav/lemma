import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneySnapshot, SavedDecisionOption, SavedDecisionOptionDraft } from '../../data/money/contract';
import type { SavedRecipeIngredient } from '../../data/money/saved-options';
import { Button, Field, Sheet } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, MoneyError, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { formText, SelectField } from './forms';
import { maskMoney, parseRupees } from './format';

type Kind = 'meal' | 'transport';
const labels = { cook: 'Cook', nearby: 'Eat nearby', delivery: 'Delivery', route: 'Route' };
const rupees = (minor?: number) => minor === undefined ? '' : String(minor / 100);

export function useSavedDecisionOptions(mode: MoneySnapshot['mode'], kind?: Kind) {
  return useQuery({ queryKey: ['money', mode === 'live' ? authOwner() : 'demo', 'saved-options', kind],
    queryFn: () => getMoneyApi().savedDecisionOptions(kind), enabled: !!kind, retry: false });
}

function EditOption({ category, existing, snapshot, onDone, onClose }: { category: Kind; existing?: SavedDecisionOption;
  snapshot: MoneySnapshot; onDone: (saved: SavedDecisionOption) => void; onClose: () => void;
}) {
  const { hidden } = useMoneyPrivacy();
  const online = useOnline();
  const [kind, setKind] = useState<SavedDecisionOptionDraft['kind']>(existing?.kind ?? (category === 'transport' ? 'route' : 'nearby'));
  const [ingredients, setIngredients] = useState(() => (existing?.ingredients ?? [undefined]).map((ingredient, key) => ({ key, ingredient })));
  const nextKey = useRef(ingredients.length);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const supplies = snapshot.supplies.filter(item => !item.archived);
  const variation = existing?.legs?.length === 1 && existing.legs[0].type === 'ride' ? existing.legs[0].sd : undefined;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !online) return;
    const form = new FormData(event.currentTarget);
    const label = formText(form, 'label'), minutes = Number(formText(form, 'minutes'));
    const amount = kind === 'cook' ? 0 : parseRupees(formText(form, 'amount'));
    if (!label || amount === null || amount < 0 || !Number.isInteger(minutes) || minutes < 1 || minutes > 360) {
      setError('Enter a name, a non-negative amount and a time of 1 to 360 minutes.'); return;
    }
    const draft: SavedDecisionOptionDraft = { id: existing?.id, kind, label, minutes, amountMinor: amount };
    if (kind === 'route') {
      const bufferText = formText(form, 'buffer'), variationText = formText(form, 'variation');
      const buffer = Number(bufferText), sd = Number(variationText);
      if (bufferText && (!Number.isInteger(buffer) || buffer < 1 || buffer > 240) || variationText && (!Number.isFinite(sd) || sd <= 0 || sd > 120)) {
        setError('Enter a delay buffer up to 240 minutes or a time variation up to 120 minutes.'); return;
      }
      if (bufferText) draft.bufferMinutes = buffer;
      if (variationText) draft.legs = [{ type: 'ride', mean: minutes, sd }];
      else if (existing?.legs?.length && variation === undefined) draft.legs = existing.legs;
    }
    if (kind === 'cook') {
      const records: SavedRecipeIngredient[] = [];
      for (const { key } of ingredients) {
        const itemId = formText(form, `supply-${key}`), quantity = formText(form, `quantity-${key}`);
        const replacement = parseRupees(formText(form, `replacement-${key}`)), topUpText = formText(form, `top-up-${key}`);
        const topUp = topUpText ? parseRupees(topUpText) : undefined;
        if (!supplies.some(supply => supply.id === itemId) || records.some(item => item.itemId === itemId) ||
          !/^\d{1,14}(?:\.\d{1,10})?$/.test(quantity) || Number(quantity) <= 0 || replacement === null || replacement < 0 ||
          topUp === null || topUp !== undefined && topUp < 0) { setError('Choose each ingredient once and enter its quantity and costs.'); return; }
        records.push({ itemId, quantity, replacementMinor: replacement, ...(topUp === undefined ? {} : { topUpMinor: topUp }) });
      }
      draft.ingredients = records;
    }
    pending.current = true; setBusy(true); setError('');
    const generation = authGeneration();
    try {
      const saved = await getMoneyApi().saveDecisionOption(draft, existing?.version ?? 0);
      if (generation === authGeneration()) onDone(saved);
    } catch { if (generation === authGeneration()) setError('The option could not be saved. Check the current details and try again.'); }
    finally { pending.current = false; setBusy(false); }
  }

  return <Sheet open title={existing ? 'Edit saved option' : category === 'transport' ? 'Save a route' : 'Save a meal option'} onClose={() => { if (!busy) onClose(); }} className="money-sheet">
    {existing && hidden ? <ShowAmounts>Show saved details</ShowAmounts> : <form className="money-form" onSubmit={save}>
      {category === 'meal' && <SelectField label="Meal option" value={kind} onChange={event => setKind(event.target.value as SavedDecisionOptionDraft['kind'])}>
        <option value="nearby">Eat nearby</option><option value="delivery">Delivery</option><option value="cook" disabled={!supplies.length}>Cook from supplies</option>
      </SelectField>}
      <Field label="Name" name="label" defaultValue={existing?.label} required maxLength={120}/>
      <div className="money-form-columns"><Field label="Time (minutes)" name="minutes" type="number" min={1} max={360} defaultValue={existing?.minutes} required/>
        {kind !== 'cook' && <Field label={kind === 'route' ? 'Fare (₹)' : 'Cost (₹)'} name="amount" inputMode="decimal" defaultValue={rupees(existing?.amountMinor)} required/>}
      </div>
      {kind === 'route' && <div className="money-form-columns">
        <Field label="Delay buffer (minutes)" name="buffer" type="number" min={1} max={240} defaultValue={existing?.bufferMinutes} optional/>
        <Field label="Typical variation (minutes)" name="variation" type="number" min={0.1} max={120} step="any" defaultValue={variation} optional/>
      </div>}
      {kind === 'cook' && <fieldset className="money-form"><legend>Tracked ingredients</legend>
        {ingredients.map(({ key, ingredient }, index) => <div className="money-form" key={key}>
          <SelectField label={`Ingredient ${index + 1}`} name={`supply-${key}`} defaultValue={ingredient?.itemId ?? ''} required>
            <option value="">Choose a supply</option>{supplies.map(item => <option key={item.id} value={item.id}><PrivateText>{`${item.label} (${item.unit})`}</PrivateText></option>)}
          </SelectField>
          <div className="money-form-columns"><Field label="Quantity used" name={`quantity-${key}`} inputMode="decimal" defaultValue={ingredient?.quantity} required/>
            <Field label="Replacement cost (₹)" name={`replacement-${key}`} inputMode="decimal" defaultValue={rupees(ingredient?.replacementMinor)} required/>
            <Field label="Top-up cost (₹)" name={`top-up-${key}`} inputMode="decimal" defaultValue={rupees(ingredient?.topUpMinor)} optional/>
          </div>
          {ingredients.length > 1 && <Button variant="ghost" onClick={() => setIngredients(rows => rows.filter(row => row.key !== key))}>Remove ingredient {index + 1}</Button>}
        </div>)}
        <Button disabled={ingredients.length >= Math.min(12, supplies.length)} onClick={() => { const key = nextKey.current++; setIngredients(rows => [...rows, { key, ingredient: undefined }]); }}>Add ingredient</Button>
      </fieldset>}
      {error && <MoneyError>{error}</MoneyError>}
      <Button type="submit" variant="primary" loading={busy} disabled={!online}>Save option</Button>
    </form>}
  </Sheet>;
}

export function SavedDecisionOptions({ kind, snapshot, read, selected, onSelection }: { kind: Kind; snapshot: MoneySnapshot;
  read: ReturnType<typeof useSavedDecisionOptions>; selected: string[]; onSelection: (ids: string[]) => void;
}) {
  const rows = read.data ?? [], online = useOnline(), { hidden } = useMoneyPrivacy();
  const [editing, setEditing] = useState<SavedDecisionOption | 'new' | null>(null);
  const [archive, setArchive] = useState<SavedDecisionOption | null>(null);
  const [archiving, setArchiving] = useState(false), [error, setError] = useState('');

  async function remove(option: SavedDecisionOption) {
    if (archiving || !online) return;
    const generation = authGeneration();
    setArchiving(true); setError('');
    try {
      await getMoneyApi().archiveDecisionOption(option.id, option.version);
      if (generation !== authGeneration()) return;
      onSelection(selected.filter(id => id !== option.id)); setArchive(null); await read.refetch();
    } catch { if (generation === authGeneration()) setError('The saved option could not be archived.'); }
    finally { setArchiving(false); }
  }

  return <section className="money-stack" aria-label={kind === 'meal' ? 'Saved meal options' : 'Saved routes'}>
    {read.isError && <MoneyError retry={() => void read.refetch()}>Saved options could not be loaded.</MoneyError>}
    {rows.length > 0 && <div className="v7-card money-list">{rows.map(row => <div className="money-row-wrap" key={row.id}>
      <label className="money-check money-saved-option"><input type="checkbox" checked={selected.includes(row.id)}
        disabled={selected.length >= 6 && !selected.includes(row.id)} onChange={event => onSelection(event.target.checked ? [...selected, row.id] : selected.filter(id => id !== row.id))}/>
        <span><PrivateText>{row.label}</PrivateText><span className="money-meta">{labels[row.kind]} · {row.minutes} min{row.kind !== 'cook' && <> · <Amount minor={row.amountMinor}/></>}</span></span>
      </label>
      <Button variant="ghost" aria-label={`Edit ${hidden ? maskMoney(row.label) : row.label}`} onClick={() => setEditing(row)}>Edit</Button>
      <Button variant="ghost" disabled={!online} aria-label={`Archive ${hidden ? maskMoney(row.label) : row.label}`} onClick={() => { setError(''); setArchive(row); }}>Archive</Button>
    </div>)}</div>}
    <Button variant="ghost" disabled={!online || rows.length >= 40} onClick={() => setEditing('new')}>{kind === 'meal' ? 'Save a meal option' : 'Save a route'}</Button>
    {editing && <EditOption category={kind} snapshot={snapshot} existing={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onDone={option => {
      setEditing(null); if (!selected.includes(option.id) && selected.length < 6) onSelection([...selected, option.id]); void read.refetch();
    }}/>}
    {archive && <Sheet open title="Archive this option?" onClose={() => { if (!archiving) setArchive(null); }} className="money-sheet">
      <div className="money-stack"><p><PrivateText>{archive.label}</PrivateText> will be removed from new comparisons.</p>
        {error && <MoneyError>{error}</MoneyError>}
        <Button variant="primary" loading={archiving} disabled={!online} onClick={() => void remove(archive)}>Archive option</Button>
      </div>
    </Sheet>}
  </section>;
}
