import { Check, Clock3, Package, Plus, ShoppingBasket, TriangleAlert } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { countStockProbability } from '../../../supabase/functions/_shared/money/supplies';
import { takeMoneyCaptureText } from '../../data/money/capture';
import type { MoneySnapshot, ShoppingItem, SupplyItem } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Field, Sheet } from '../../ui/v7/components';
import { Grade, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection , PrivateText } from './components';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';
import { moneyDate } from './format';

const quantityFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const formatQuantity = (quantity: string | number) => Number.isFinite(Number(quantity)) ? quantityFormat.format(Number(quantity)) : '—';
const statusLabels: Record<SupplyItem['status'], string> = { enough: 'Enough', check: 'Check', low: 'Low', out: 'Out' };
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

function SupplyChip({ item, soon, onClick }: { item: SupplyItem; soon: boolean; onClick?: () => void }) {
  const label = soon ? 'Use soon' : statusLabels[item.status];
  const tone = soon || item.status !== 'enough' ? 'warning' : 'good';
  const icon = soon ? <Clock3 aria-hidden="true"/> : tone === 'good' ? <Check aria-hidden="true"/> : <TriangleAlert aria-hidden="true"/>;
  return onClick ? <button type="button" className="money-chip" data-tone={tone} aria-label={`Update ${item.label}, ${label}`} onClick={onClick}>{icon}{label}</button>
    : <span className="money-chip" data-tone={tone}>{icon}{label}</span>;
}

function supplyNote(item: SupplyItem, today: string, mode: MoneySnapshot['mode']) {
  const remaining = Number(item.estimatedQuantity);
  if (mode === 'demo' && item.label === 'Pens' && item.quantity === '6' && item.observedOn === '2026-11-12') {
    const stock = { units: 6, shape: 5, rate: 50, elapsedDays: Math.max(0, daysBetween(item.observedOn, today)) };
    const probability = Math.round(100 * countStockProbability(stock, 3));
    return `About ${formatQuantity(remaining)} usable · ${probability}% chance of at least 3`;
  }
  if (remaining === 0) return 'None left';
  if (item.status === 'out') return 'Out';
  if (item.dailyRate > 0 && remaining > 0) {
    const days = Math.round(remaining / item.dailyRate);
    return days <= 1 ? 'Likely out tomorrow' : `About ${days} days left`;
  }
  return `${item.grade === 'estimated' ? 'About ' : ''}${formatQuantity(remaining)} ${item.unit}`;
}

function useSupplyObservation(snapshot: MoneySnapshot, close: () => void) {
  const action = useMoneyAction();
  async function observe(item: SupplyItem, quantity: string, kind: 'count' | 'level' = 'count') {
    const next = Number(quantity);
    if (!quantity || !Number.isFinite(next) || next < 0) { action.setError('Enter a quantity of zero or more.'); return; }
    const patch = { quantity, observedOn: snapshot.asOf.slice(0, 10), kind };
    const receipt = await action.doCommand(makeMoneyCommand('supply_items', 'observe', patch, item.id, item.version), { label: 'Stock updated', undo: result => {
      const record = result.changed.find(row => row.resource === 'supply_items' && row.id === item.id);
      return record ? makeMoneyCommand('supply_items', 'observe', { ...patch, quantity: item.quantity, kind: 'count' }, item.id, record.version) : null;
    } });
    if (receipt) close();
  }
  return { ...action, observe };
}

function StockSheet({ item, snapshot, close, initial }: { item: SupplyItem; snapshot: MoneySnapshot; close: () => void; initial?: string }) {
  const action = useSupplyObservation(snapshot, close);
  const count = initial ? /\b\d+(?:\.\d+)?\b/.exec(initial)?.[0] : undefined;
  function save(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void action.observe(item, formText(new FormData(event.currentTarget), 'quantity')); }
  return <Sheet open title={`Update ${item.label}`} onClose={() => { if (!action.busy) close(); }} className="money-sheet">
    <form className="money-form" onSubmit={save}>
      <p className="money-meta">Last recorded {formatQuantity(item.quantity)} {item.unit} on {moneyDate(item.observedOn)}.</p>
      <Field name="quantity" label={`How much is left (${item.unit})?`} defaultValue={count ?? item.estimatedQuantity} type="number" step="any" min={0} required autoFocus/>
      {action.error && <MoneyError>{action.error}</MoneyError>}
      <div className="money-actions"><Button variant="primary" type="submit" loading={action.busy}>Update stock</Button>
        <Button disabled={action.busy} onClick={() => void action.observe(item, '0')}>Finished</Button></div>
    </form>
  </Sheet>;
}

export function Supplies({ snapshot, useFirst = false }: { snapshot: MoneySnapshot; useFirst?: boolean }) {
  const [observing, setObserving] = useState<SupplyItem | null>(null);
  const items = snapshot.supplies.filter(item => !item.archived);
  const today = snapshot.asOf.slice(0, 10);
  const perishable = items.filter(item => item.expiresOn && Number(item.estimatedQuantity) > 0 && daysBetween(today, item.expiresOn) <= 2)
    .sort((a, b) => a.expiresOn!.localeCompare(b.expiresOn!));
  const areas = Array.from(new Set(items.map(item => item.area)));
  const suggestions = items.filter(item => item.status === 'low' || item.status === 'out');
  return <div className="money-stack">
    {!items.length && <MoneyEmpty title="No supplies yet" action={<MoneyLink to="/money/supplies/add" primary><Plus aria-hidden="true"/>Track an item</MoneyLink>}>Start with groceries or supplies you regularly run out of.</MoneyEmpty>}
    {!!perishable.length && <MoneySection title="Use first"><div className="v7-card money-list money-use-first">{perishable.map(item => <MoneyRow key={item.id} leading={<Clock3/>}
      title={item.label} meta={`Use by ${moneyDate(item.expiresOn)}`} to={`/money/supplies/${item.id}`}/>)}</div></MoneySection>}
    {useFirst && !perishable.length && items.length > 0 && <MoneyEmpty title="Nothing needs using soon">Items with an upcoming use-by date appear here.</MoneyEmpty>}
    {!useFirst && <><div className="money-two-columns">{areas.map(area => <MoneySection key={area} title={area}><div className="v7-card money-list">
      {items.filter(item => item.area === area).map(item => <div className="money-row-wrap" key={item.id}>
        <MoneyRow title={item.label} meta={supplyNote(item, today, snapshot.mode)} to={`/money/supplies/${item.id}`}
          trailing={item.status === 'enough' ? <Grade grade={item.grade} asOf={item.observedOn}/> : undefined}/>
        <SupplyChip item={item} soon={perishable.includes(item)} onClick={() => setObserving(item)}/>
      </div>)}
    </div></MoneySection>)}</div>
    {!!suggestions.length && <MoneySection title="Shopping list"><div className="v7-card money-list"><MoneyRow title={suggestions.slice(0, 4).map(item => item.label).join(' · ')} meta="From low and out-of-stock supplies" leading={<ShoppingBasket/>} to="/money/supplies/list"/></div></MoneySection>}
    {!!items.length && <div className="money-actions"><MoneyLink to="/money/supplies/add"><Plus aria-hidden="true"/>Track an item</MoneyLink></div>}</>}
    {observing && <StockSheet key={observing.id} item={observing} snapshot={snapshot} close={() => setObserving(null)}/>}
  </div>;
}

export function SupplyAdd({ snapshot }: { snapshot: MoneySnapshot }) {
  const [draft] = useState(takeMoneyCaptureText);
  const [selected, setSelected] = useState(() => snapshot.supplies.find(row => !row.archived && (draft.toLowerCase().includes(row.label.toLowerCase()) || draft.toLowerCase().includes(row.label.toLowerCase().replace(/s$/, ''))))?.id ?? '');
  const [editing, setEditing] = useState(Boolean(selected));
  const action = useMoneyAction(), navigate = useNavigate();
  const current = snapshot.supplies.find(row => row.id === selected);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const label = formText(form, 'label'), area = formText(form, 'area'), unit = formText(form, 'unit');
    const quantity = formText(form, 'quantity'), reorderAt = Number(formText(form, 'reorderAt'));
    if (!label || !area || !unit || !quantity || !Number.isFinite(Number(quantity)) || Number(quantity) < 0 || !Number.isFinite(reorderAt) || reorderAt < 0) { action.setError('Enter a supply and non-negative quantities.'); return; }
    const command = makeMoneyCommand('supply_items', 'create', { label, area, unit, quantity, reorderAt, observedOn: snapshot.asOf.slice(0, 10), expiresOn: formText(form, 'expiresOn') || null });
    const result = await action.doCommand(command, { label: 'Supply added' });
    if (result) navigate(`/money/supplies/${command.target.id}`, { replace: true });
  }
  return <div className="money-stack">
    {!!snapshot.supplies.length && <div className="v7-card money-form"><SelectField label="Update a tracked item" value={selected} onChange={event => { setSelected(event.target.value); setEditing(Boolean(event.target.value)); }}>
      <option value="">Choose an item</option>{snapshot.supplies.filter(row => !row.archived).map(row => <option key={row.id} value={row.id}><PrivateText>{row.label}</PrivateText></option>)}</SelectField>
      {current && <Button onClick={() => setEditing(true)}>Update {current.label}</Button>}</div>}
    <MoneySection title="Track a new item"><form className="v7-card money-form" onSubmit={save}>
      <Field name="label" label="Item" required maxLength={120} placeholder="e.g. Gel pens"/>
      <div className="money-form-columns"><Field name="area" label="Area" defaultValue="Kitchen" maxLength={60} required/><Field name="unit" label="Unit" defaultValue="items" maxLength={24} required/></div>
      <div className="money-form-columns"><Field name="quantity" label="Quantity left" type="number" step="any" min={0} defaultValue="1" required/><Field name="reorderAt" label="Low at" type="number" step="any" min={0} defaultValue="1" required/></div>
      <Field name="expiresOn" label="Use by" type="date" optional/>
      {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Track item</Button>
    </form></MoneySection>
    {editing && current && <StockSheet key={current.id} item={current} snapshot={snapshot} initial={draft} close={() => { setEditing(false); navigate(`/money/supplies/${current.id}`, { replace: true }); }}/>}
  </div>;
}

export function SupplyDetail({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const [editing, setEditing] = useState(false);
  const item = snapshot.supplies.find(row => row.id === id && !row.archived);
  if (!item) return <MoneyEmpty title="Supply unavailable" action={<MoneyLink to="/money/supplies">See supplies</MoneyLink>}/>;
  const today = snapshot.asOf.slice(0, 10);
  return <div className="money-stack">
    <div className="v7-card money-stack"><div className="money-between"><h2 className="money-figure-xl">{item.label}</h2><SupplyChip item={item} soon={Boolean(item.expiresOn && daysBetween(today, item.expiresOn) <= 2)}/></div>
      <p>{supplyNote(item, today, snapshot.mode)}</p><Grade grade={item.grade} asOf={item.observedOn}/>
      {item.dailyRate > 0 && <p className="money-meta">Uses about {formatQuantity(item.dailyRate)} {item.unit} per day.</p>}
      {item.expiresOn && <p className="money-meta">Use by {moneyDate(item.expiresOn)}</p>}
    </div>
    <MoneySection title="Last observation"><div className="v7-card money-list"><MoneyRow title={`${formatQuantity(item.quantity)} ${item.unit}`} meta={moneyDate(item.observedOn)} leading={<Package/>} trailing={<Grade grade="reported"/>}/></div></MoneySection>
    <Button variant="primary" onClick={() => setEditing(true)}>Update stock</Button>
    {editing && <StockSheet item={item} snapshot={snapshot} close={() => setEditing(false)}/>}
  </div>;
}

export function ShoppingList({ snapshot }: { snapshot: MoneySnapshot }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ShoppingItem | null>(null);
  const action = useMoneyAction();
  const list = snapshot.shoppingList?.filter(row => row.status === 'needed') ?? [];
  const supplies = snapshot.supplies.filter(item => !item.archived);
  const items = supplies.filter(item => (item.status === 'out' || item.status === 'low') && !list.some(row => row.supplyId === item.id))
    .sort((a, b) => Number(a.status !== 'out') - Number(b.status !== 'out')).slice(0, 10);
  async function add(itemId: string, quantity: string) {
    if (!supplies.some(item => item.id === itemId) || !quantity || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) { action.setError('Choose a supply and a positive quantity.'); return; }
    const result = await action.doCommand(makeMoneyCommand('supply_list_items', 'add', { itemId, quantity }), { label: 'Added to shopping list' });
    if (result) setAdding(false);
  }
  async function update(item: ShoppingItem, operation: 'mark_bought' | 'remove') {
    const result = await action.doCommand(makeMoneyCommand('supply_list_items', operation, {}, item.id, item.version), { label: operation === 'mark_bought' ? 'Marked bought' : 'Removed from list' });
    if (result) setEditing(null);
  }
  return <div className="money-stack">
    <div className="money-between"><p className="money-meta">{list.length} to buy</p><Button disabled={!supplies.length} onClick={() => { action.setError(null); setAdding(true); }}>Add item</Button></div>
    {!!list.length && <MoneySection title="To buy"><div className="v7-card money-list">{list.slice(0, 10).map(row => {
      const item = supplies.find(supply => supply.id === row.supplyId);
      return <div className="money-row-wrap" key={row.id}><MoneyRow title={row.title || item?.label || 'Supply'} meta={`${formatQuantity(row.quantity)} ${item?.unit ?? ''}`} leading={<ShoppingBasket/>} onClick={() => { action.setError(null); setEditing(row); }}/>
        <button type="button" className="money-chip" data-tone="good" onClick={() => void update(row, 'mark_bought')} disabled={action.busy} aria-label={`Mark ${row.title || item?.label || 'supply'} bought`}><Check aria-hidden="true"/>Bought</button></div>;
    })}</div></MoneySection>}
    {items.length ? <MoneySection title="Suggested for your next shop"><div className="v7-card money-list">{items.map(item => <MoneyRow key={item.id} title={item.label} leading={<ShoppingBasket/>}
      meta={statusLabels[item.status]} onClick={() => void add(item.id, '1')} trailing={<span className="money-meta">Add to list</span>}/>)}</div></MoneySection>
      : !list.length && <MoneyEmpty title="Shopping list is clear">Supplies that are low or out appear here as suggestions.</MoneyEmpty>}
    {action.error && !adding && !editing && <MoneyError>{action.error}</MoneyError>}
    <Link className="money-action" to="/money/supplies">See all supplies</Link>
    {adding && <Sheet open title="Add to shopping list" onClose={() => { if (!action.busy) setAdding(false); }} className="money-sheet">
      <form className="money-form" onSubmit={event => { event.preventDefault(); const fields = new FormData(event.currentTarget); void add(formText(fields, 'itemId'), formText(fields, 'quantity')); }}>
        <SelectField name="itemId" label="Supply" required><option value="">Choose a supply</option>{supplies.map(item => <option key={item.id} value={item.id}><PrivateText>{item.label}</PrivateText></option>)}</SelectField>
        <Field name="quantity" label="Quantity" type="number" min="0.0000000001" step="any" defaultValue="1" required/>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Add item</Button>
      </form>
    </Sheet>}
    {editing && <Sheet open title={editing.title || 'Shopping item'} onClose={() => { if (!action.busy) setEditing(null); }} className="money-sheet">
      <div className="money-stack">{action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button variant="primary" loading={action.busy} onClick={() => void update(editing, 'mark_bought')}>Mark bought</Button><Button disabled={action.busy} onClick={() => void update(editing, 'remove')}>Remove from list</Button></div>
      </div>
    </Sheet>}
  </div>;
}
