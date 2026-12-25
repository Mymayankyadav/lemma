import { Check, ChevronRight, Plus, ShoppingBasket, TriangleAlert } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import type { MoneySnapshot, ShoppingItem, SupplyItem } from '../../data/money/contract';
import { useMoneySupplyHistory } from '../../data/money/queries';
import { makeMoneyCommand } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import { Button, Sheet } from '../../ui/v7/components';
import { Checkbox, Sheet as V8Sheet } from '../../ui/v8';
import { MoneyField as Field } from './MoneyField';
import { Grade, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { MoneyDateChoices, formText, SelectField, useMoneyCaptureDraft } from './forms';
import { moneyViewDate, moneyDate } from './format';
import { CheckPrice } from './PriceCheck';
import { SupplyRowGesture } from './SupplyRowGesture';
import { SupplyHistory } from './SupplyHistory';
import { DecisionVerdictBanner } from './DecisionVerdictBanner';
import { shoppingVerdict } from './decisionVerdict';
import { InventoryWidget, inventoryEnabled } from './workspace/stock/StockWidget';
import { StockPanel } from './workspace/stock/StockPanel';
import './assets.css';

const quantityFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const formatQuantity = (quantity: string | number) => quantity !== '' && Number.isFinite(Number(quantity)) ? quantityFormat.format(Number(quantity)) : '—';
function readQuantity(raw: string): string | null {
  const quantity = raw.replace(/^\./, '0.').replace(/^0+(?=\d)/, '').replace(/\.$/, '');
  return /^(0|[1-9]\d{0,13})(\.\d{1,10})?$/.test(quantity) ? quantity : null;
}
const statusLabels: Record<SupplyItem['status'], string> = { enough: 'Enough', check: 'Count needed', low: 'Running low', out: 'Out' };
const levelChoices = [{ value: 'enough', label: 'Enough' }, { value: 'low', label: 'Low' }, { value: 'out', label: 'Finished' }] as const;
type StockLevel = typeof levelChoices[number]['value'];
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

function stockStatus(item: SupplyItem): SupplyItem['status'] {
  if (item.status !== 'check' || item.grade === 'missing' || item.grade === 'stale' || !item.estimatedQuantity) return item.status;
  const quantity = Number(item.estimatedQuantity);
  return quantity <= 0 ? 'out' : quantity <= item.reorderAt ? 'low' : 'enough';
}

function SupplyStatus({ item, today }: { item: SupplyItem; today: string }) {
  if (useByNote(item, today)) return <span className="money-chip" data-tone="warning"><TriangleAlert aria-hidden="true"/>
    {item.expiresOn! < today ? 'Use-by date passed' : 'Use soon'}</span>;
  const status = stockStatus(item);
  const Icon = status === 'enough' ? Check : TriangleAlert;
  return <span className="money-chip" data-tone={status === 'enough' ? 'good' : status === 'out' ? 'blocked' : 'warning'}><Icon aria-hidden="true"/>{statusLabels[status]}</span>;
}

function stockQuantity(item: SupplyItem) {
  if (item.estimatedQuantity === '') return item.levelState ? null : 'Quantity unknown';
  const remaining = Number(item.estimatedQuantity);
  if (item.status === 'out' || remaining === 0) return null;
  if (item.grade === 'missing') return 'Quantity unknown';
  const unit = item.unit === 'usable' || item.unit === 'items' ? '' : ` ${item.unit}`;
  return `${item.grade === 'estimated' ? 'About ' : ''}${formatQuantity(remaining)}${unit} left`;
}

function useByNote(item: SupplyItem, today: string) {
  if (!item.expiresOn) return null;
  const days = daysBetween(today, item.expiresOn);
  if (days > 2 || stockStatus(item) === 'out') return null;
  return `Use by ${moneyDate(item.expiresOn)} · ${days < 0 ? 'Date passed' : days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`}`;
}

export function stockToUseFirst(items: SupplyItem[], today: string) {
  return items.filter(item => !item.archived && useByNote(item, today) &&
    (item.levelState === 'enough' || item.levelState === 'low' || Number(item.estimatedQuantity) > 0))
    .sort((a, b) => a.expiresOn!.localeCompare(b.expiresOn!));
}

const lastStock = (item: SupplyItem) => item.levelState ? levelChoices.find(choice => choice.value === item.levelState)?.label ?? 'Level recorded'
  : item.quantity === '' ? 'Quantity unknown' : `${formatQuantity(item.quantity)} ${item.unit}`;

function useSupplyObservation(snapshot: MoneySnapshot, close: () => void) {
  const action = useMoneyAction();
  async function observe(item: SupplyItem, raw: string, level?: StockLevel) {
    const quantity = readQuantity(raw);
    if (!quantity) { action.setError('Enter a quantity of zero or more.'); return; }
    const observedOn = moneyViewDate(snapshot);
    const patch = level ? { quantity: '0', observedOn, kind: 'level', levelState: level } : { quantity, observedOn, kind: 'count' };
    const receipt = await action.doCommand(makeMoneyCommand('supply_items', 'observe', patch, item.id, item.version), { label: 'Stock updated', undo: result => {
      const record = result.changed.find(row => row.resource === 'supply_items' && row.id === item.id);
      const previous = item.levelState ? { quantity: '0', observedOn, kind: 'level', levelState: item.levelState }
        : item.quantity !== '' ? { quantity: item.quantity, observedOn, kind: 'count' } : null;
      return record && previous ? makeMoneyCommand('supply_items', 'observe', previous, item.id, record.version) : null;
    } });
    if (receipt) close();
  }
  return { ...action, observe };
}

function BoughtStockSheet({ item, snapshot, close }: { item: SupplyItem; snapshot: MoneySnapshot; close: () => void }) {
  const action = useMoneyAction();
  const history = useMoneySupplyHistory(item.id);
  const { hidden } = useMoneyPrivacy();
  const previousPack = hidden ? undefined : history.data?.find(row => row.kind === 'purchase' && Number(row.quantity) > 0)?.quantity;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = readQuantity(formText(new FormData(event.currentTarget), 'quantity'));
    if (!quantity || Number(quantity) <= 0) { action.setError('Enter a quantity greater than zero.'); return; }
    const receipt = await action.doCommand(makeMoneyCommand('supply_items', 'observe', {
      quantity, kind: 'purchase', observedOn: moneyViewDate(snapshot),
    }, item.id, item.version), { label: 'Purchase added to stock' });
    if (receipt) close();
  }
  return <Sheet open title={<PrivateText>{`Bought ${item.label}`}</PrivateText>} onClose={() => { if (!action.busy) close(); }} className="money-sheet">
    {history.isLoading ? <p role="status" className="money-meta">Loading recent purchases…</p> : <form className="money-form" onSubmit={save}>
      <Field name="quantity" label={`How much did you buy (${item.unit})?`} defaultValue={previousPack ?? '1'} type="number" step="any" min="0.0000000001" required autoFocus/>
      {action.error && <MoneyError>{action.error}</MoneyError>}
      <Button type="submit" variant="primary" loading={action.busy}>Add to stock</Button>
    </form>}
  </Sheet>;
}

function StockSheet({ item, snapshot, close, initial }: { item: SupplyItem; snapshot: MoneySnapshot; close: () => void; initial?: string }) {
  const action = useSupplyObservation(snapshot, close);
  const { hidden } = useMoneyPrivacy();
  const count = initial ? /\b\d+(?:\.\d+)?\b/.exec(initial)?.[0] : undefined;
  const level = initial?.match(/\b(enough|low|out|finished)\b/i)?.[0]?.toLowerCase();
  const suggested = levelChoices.find(choice => choice.value === level || choice.label.toLowerCase() === level);
  function save(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void action.observe(item, formText(new FormData(event.currentTarget), 'quantity')); }
  return <Sheet open title={<PrivateText>{`Update ${item.label}`}</PrivateText>} onClose={() => { if (!action.busy) close(); }} className="money-sheet">
    <form className="money-form" onSubmit={save}>
      <p className="money-meta">Last recorded <PrivateText>{lastStock(item)}</PrivateText> on {moneyDate(item.observedOn)}.</p>
      {suggested && <p className="money-meta">Capture suggested {suggested.label.toLowerCase()}.</p>}
      <div className="money-actions" role="group" aria-label="Record stock level">
        {levelChoices.map(choice => <Button key={choice.value} disabled={action.busy} onClick={() => void action.observe(item, '0', choice.value)}>{choice.label}</Button>)}
      </div>
      <Field name="quantity" label={`How much is left (${item.unit})?`} defaultValue={count ?? (hidden ? '' : item.estimatedQuantity)} type="number" step="any" min={0} required autoFocus/>
      {action.error && <MoneyError>{action.error}</MoneyError>}
      <Button variant="primary" type="submit" loading={action.busy}>Save quantity</Button>
    </form>
  </Sheet>;
}

export function Supplies({ snapshot, useFirst = false, combined = false }: { snapshot: MoneySnapshot; useFirst?: boolean; combined?: boolean }) {
  const [observing, setObserving] = useState<string | null>(null);
  const [bought, setBought] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [pendingLevel, setPendingLevel] = useState<{ id: string; level: StockLevel } | null>(null);
  const savingLevel = useRef(false);
  const action = useSupplyObservation(snapshot, () => undefined);
  const today = moneyViewDate(snapshot);
  const items = snapshot.supplies.filter(item => !item.archived).map((item): SupplyItem => {
    if (pendingLevel?.id !== item.id) return item;
    const { level } = pendingLevel;
    return { ...item, levelState: level, status: level, quantity: '', estimatedQuantity: level === 'out' ? '0' : '',
      levelEstimate: undefined, grade: 'reported', observedOn: today };
  });
  const staleItems = items.filter(item => item.grade === 'missing' && !item.levelState || daysBetween(item.observedOn, today) > (item.expiresOn ? 7 : 45));
  async function setLevel(item: SupplyItem, level: StockLevel) {
    if (savingLevel.current) return;
    savingLevel.current = true;
    setPendingLevel({ id: item.id, level });
    try { await action.observe(item, '0', level); }
    finally { savingLevel.current = false; setPendingLevel(null); }
  }
  const observationItem = items.find(item => item.id === observing);
  const boughtItem = items.find(item => item.id === bought);
  const perishable = stockToUseFirst(items, today);
  const areas = Array.from(new Set(items.map(item => item.area)));
  const suggestions = items.filter(item => stockStatus(item) === 'low' || stockStatus(item) === 'out');
  function inventoryRow(item: SupplyItem) {
    const useBy = useByNote(item, today);
    return <SupplyRowGesture key={item.id} onHold={() => setObserving(item.id)} onBought={() => setBought(item.id)}
      onFinished={() => { if (item.status !== 'out') void setLevel(item, 'out'); }}>
      <div className="money-supply-row" data-urgent={useBy ? true : undefined}>
        <MoneyRow title={<PrivateText>{item.label}</PrivateText>} meta={<PrivateText>{useBy ?? stockQuantity(item)}</PrivateText>} to={`/money/supplies/${item.id}`}
          trailing={<span className="money-supply-status"><SupplyStatus item={item} today={today}/><ChevronRight className="money-row-end" aria-hidden="true"/></span>}/>
      </div>
    </SupplyRowGesture>;
  }
  return <div className="money-stack money-supplies">
    {!items.length && !(combined && useFirst) && <MoneyEmpty title="No supplies yet" action={<MoneyLink to="/money/supplies/add" primary><Plus aria-hidden="true"/>Track an item</MoneyLink>}>Start with groceries or supplies you regularly run out of.</MoneyEmpty>}
    {useFirst && !!perishable.length && inventoryEnabled() && <InventoryWidget snapshot={snapshot} items={perishable}/>}
    {useFirst && !!perishable.length && <div className="v7-card money-list">{perishable.map(inventoryRow)}</div>}
    {useFirst && !perishable.length && (combined || items.length > 0) && <MoneyEmpty title="Nothing needs using soon">Items with an upcoming use-by date appear here.</MoneyEmpty>}
    {!useFirst && <><div className="money-two-columns">{areas.map(area => <MoneySection key={area} title={<PrivateText>{area}</PrivateText>}><div className="v7-card money-list">
      {items.filter(item => item.area === area).map(inventoryRow)}
    </div></MoneySection>)}</div>
    {!combined && !!suggestions.length && <MoneySection title="Shopping list"><div className="v7-card money-list"><MoneyRow title={<PrivateText>{suggestions.slice(0, 4).map(item => item.label).join(' · ')}</PrivateText>} meta="From low and out-of-stock supplies" leading={<ShoppingBasket/>} to="/money/supplies/list"/></div></MoneySection>}
    {!!items.length && <div className="money-actions"><Button onClick={() => setUpdating(true)}>Update stock</Button><MoneyLink to="/money/supplies/add"><Plus aria-hidden="true"/>Track an item</MoneyLink></div>}</>}
    {action.error && !updating && <MoneyError>{action.error}</MoneyError>}
    {observationItem && <StockSheet key={observationItem.id} item={observationItem} snapshot={snapshot} close={() => setObserving(null)}/>}
    {boughtItem && <BoughtStockSheet key={boughtItem.id} item={boughtItem} snapshot={snapshot} close={() => setBought(null)}/>}
    {updating && <Sheet open title="Update stock" onClose={() => { if (!action.busy) setUpdating(false); }} className="money-sheet">
      {!staleItems.length ? <p>Stock observations are up to date.</p> : staleItems.map(item => <div key={item.id} className="money-stack">
        <h3 className="v7-card-title"><PrivateText>{item.label}</PrivateText></h3>
        <div className="money-actions" role="group" aria-label="Record stock level">{levelChoices.map(choice =>
          <Button key={choice.value} disabled={action.busy} onClick={() => void setLevel(item, choice.value)}>{choice.label}</Button>)}</div>
      </div>)}
      {action.error && <MoneyError>{action.error}</MoneyError>}
    </Sheet>}
  </div>;
}

export function SupplyAdd({ snapshot }: { snapshot: MoneySnapshot }) {
  const draft = useMoneyCaptureDraft('/money/supplies/add');
  const [selected, setSelected] = useState(() => snapshot.supplies.find(row => !row.archived && (draft.toLowerCase().includes(row.label.toLowerCase()) || draft.toLowerCase().includes(row.label.toLowerCase().replace(/s$/, ''))))?.id ?? '');
  const [editing, setEditing] = useState(Boolean(selected));
  const action = useMoneyAction(), navigate = useNavigate();
  const current = snapshot.supplies.find(row => row.id === selected);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const label = formText(form, 'label'), area = formText(form, 'area'), unit = formText(form, 'unit');
    const quantity = readQuantity(formText(form, 'quantity')), reorderAt = Number(formText(form, 'reorderAt'));
    const dailyRate = formText(form, 'dailyRate');
    if (!label || !area || !unit || !quantity || !Number.isFinite(reorderAt) || reorderAt < 0) { action.setError('Enter a supply and non-negative quantities.'); return; }
    if (dailyRate && (!Number.isFinite(Number(dailyRate)) || Number(dailyRate) < 0)) { action.setError('Enter a non-negative daily amount.'); return; }
    const command = makeMoneyCommand('supply_items', 'create', { label, area, unit, quantity, reorderAt, observedOn: moneyViewDate(snapshot), expiresOn: formText(form, 'expiresOn') || null,
      ...(dailyRate ? { dailyRate: Number(dailyRate) } : {}) });
    const result = await action.doCommand(command, { label: 'Supply added' });
    if (result) navigate(`/money/supplies/${command.target.id}`, { replace: true });
  }
  return <div className="money-stack">
    {!!snapshot.supplies.length && <div className="v7-card money-form"><SelectField label="Update a tracked item" value={selected} onChange={event => { setSelected(event.target.value); setEditing(Boolean(event.target.value)); }}>
      <option value="">Choose an item</option>{snapshot.supplies.filter(row => !row.archived).map(row => <option key={row.id} value={row.id}><PrivateText>{row.label}</PrivateText></option>)}</SelectField>
      {current && <Button onClick={() => setEditing(true)}>Update <PrivateText>{current.label}</PrivateText></Button>}</div>}
    <MoneySection title="Track a new item"><form className="v7-card money-form" onSubmit={save}>
      <Field name="label" label="Item" required maxLength={120} placeholder="e.g. Gel pens"/>
      <div className="money-form-columns"><Field name="area" label="Area" defaultValue="Kitchen" maxLength={60} required/><Field name="unit" label="Unit" defaultValue="items" maxLength={24} required/></div>
      <div className="money-form-columns"><Field name="quantity" label="Quantity left" type="number" step="any" min={0} defaultValue="1" required/><Field name="reorderAt" label="Low at" type="number" step="any" min={0} defaultValue="1" required/></div>
      <div className="money-form-columns"><Field name="dailyRate" label="Use per day" type="number" step="any" min={0} optional/>
        <MoneyDateChoices today={moneyViewDate(snapshot)} name="expiresOn" label="Use by" optional/></div>
      {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Track item</Button>
    </form></MoneySection>
    {editing && current && <StockSheet key={current.id} item={current} snapshot={snapshot} initial={draft} close={() => { setEditing(false); navigate(`/money/supplies/${current.id}`, { replace: true }); }}/>}
  </div>;
}

export function SupplyDetail({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const [editing, setEditing] = useState(false);
  const [bought, setBought] = useState(false);
  const item = snapshot.supplies.find(row => row.id === id && !row.archived);
  if (!item) return <MoneyEmpty title="Supply unavailable" action={<MoneyLink to="/money/supplies">See supplies</MoneyLink>}/>;
  const today = moneyViewDate(snapshot);
  const estimate = item.levelEstimate;
  return <div className="money-stack">
    <div className="v7-card money-stack"><div className="money-between"><h2 className="v7-card-title"><PrivateText>{item.label}</PrivateText></h2><SupplyStatus item={item} today={today}/></div>
      {!inventoryEnabled() && <>{stockQuantity(item) && <p><PrivateText>{stockQuantity(item)}</PrivateText></p>}<Grade grade={item.grade} asOf={item.observedOn}/>
      {estimate && <p className="money-meta">Estimated quantity <PrivateText>{`${formatQuantity(estimate.low)}–${formatQuantity(estimate.high)} ${item.unit}`}</PrivateText>.
        {estimate.runout.low !== null && estimate.runout.high !== null && <> Estimated time to run out <PrivateText>{`${formatQuantity(estimate.runout.low)}–${formatQuantity(estimate.runout.high)} days`}</PrivateText>.</>}
      </p>}
      {item.dailyRate > 0 && <p className="money-meta">Uses about <PrivateText>{`${formatQuantity(item.dailyRate)} ${item.unit}`}</PrivateText> per day.</p>}
      {item.expiresOn && <p className={useByNote(item, today) ? 'money-meta money-supply-urgent' : 'money-meta'}>{useByNote(item, today) ?? `Use by ${moneyDate(item.expiresOn)}`}</p>}
      </>}
    </div>
    {inventoryEnabled() && <StockPanel key={item.id} item={item} snapshot={snapshot}/>}
    <SupplyHistory item={item} today={today}/>
    <div className="money-actions"><Button variant={inventoryEnabled() ? undefined : "primary"} onClick={() => setEditing(true)}>Update stock</Button>
      <Button onClick={() => setBought(true)}>Record purchase</Button></div>
    {editing && <StockSheet item={item} snapshot={snapshot} close={() => setEditing(false)}/>}
    {bought && <BoughtStockSheet item={item} snapshot={snapshot} close={() => setBought(false)}/>}
  </div>;
}

export function ShoppingList({ snapshot }: { snapshot: MoneySnapshot }) {
  const v8 = isFlagOn('v8Look');
  const ShoppingSheet = v8 ? V8Sheet : Sheet;
  const sheetStyle = v8 ? {} : { className: 'money-sheet' };
  const { hidden } = useMoneyPrivacy();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ShoppingItem | null>(null);
  const action = useMoneyAction();
  const list = snapshot.shoppingList?.filter(row => row.status === 'needed') ?? [];
  const supplies = snapshot.supplies.filter(item => !item.archived);
  const checkPrice = editing ? <CheckPrice key={editing.id} mode={snapshot.mode}/> : null;
  const items = supplies.filter(item => ['out', 'low'].includes(stockStatus(item)) && !list.some(row => row.supplyId === item.id))
    .sort((a, b) => Number(stockStatus(a) !== 'out') - Number(stockStatus(b) !== 'out')).slice(0, 10);
  const verdict = shoppingVerdict();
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
    <div className="v7-card money-between"><p className="money-meta">{list.length} to buy</p><Button disabled={!supplies.length} onClick={() => { action.setError(null); setAdding(true); }}>Add item</Button></div>
    {!!list.length && <MoneySection title="To buy"><div className="v7-card money-list">{list.slice(0, 10).map(row => {
      const item = supplies.find(supply => supply.id === row.supplyId);
      const title = row.title || item?.label || 'Supply';
      const content = <div className="money-row-wrap" key={row.id}>
        <MoneyRow title={v8 ? <PrivateText>{title}</PrivateText> : title} meta={`${formatQuantity(row.quantity)} ${item?.unit ?? ''}`}
          leading={<ShoppingBasket/>} onClick={() => { action.setError(null); setEditing(row); }}/>
        {v8 ? <Checkbox checked={false} label="Bought" disabled={action.busy} onChange={() => void update(row, 'mark_bought')}/> :
          <button type="button" className="money-chip" data-tone="good" onClick={() => void update(row, 'mark_bought')} disabled={action.busy}
            aria-label={`Mark ${row.title || item?.label || 'supply'} bought`}><Check aria-hidden="true"/>Bought</button>}
      </div>;
      return v8 ? <div key={row.id} className="money-verdict-item" role="group" aria-label={hidden ? 'Shopping item' : title}>
        {content}<DecisionVerdictBanner value={verdict} compact priceSlot="shopping-list"/>
      </div> : content;
    })}</div></MoneySection>}
    {items.length ? <MoneySection title="Suggested for your next shop"><div className="v7-card money-list">{items.map(item => {
      const row = <MoneyRow key={item.id} title={v8 ? <PrivateText>{item.label}</PrivateText> : item.label} leading={<ShoppingBasket/>}
        meta={statusLabels[stockStatus(item)]} onClick={() => void add(item.id, '1')} trailing={<span className="money-meta">Add to list</span>}/>;
      return v8 ? <div key={item.id} className="money-verdict-item">{row}<DecisionVerdictBanner value={verdict} compact priceSlot="shopping-list"/></div> : row;
    })}</div></MoneySection>
      : !list.length && <MoneyEmpty title="Shopping list is clear">Supplies that are low or out appear here as suggestions.</MoneyEmpty>}
    {action.error && !adding && !editing && <MoneyError>{action.error}</MoneyError>}
    {adding && <ShoppingSheet open title="Add to shopping list" onClose={() => { if (!action.busy) setAdding(false); }} {...sheetStyle}>
      <form className="money-form" onSubmit={event => { event.preventDefault(); const fields = new FormData(event.currentTarget); void add(formText(fields, 'itemId'), formText(fields, 'quantity')); }}>
        <SelectField name="itemId" label="Supply" required><option value="">Choose a supply</option>{supplies.map(item => <option key={item.id} value={item.id}><PrivateText>{item.label}</PrivateText></option>)}</SelectField>
        <Field name="quantity" label="Quantity" type="number" min="0.0000000001" step="any" defaultValue="1" required/>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Add item</Button>
      </form>
    </ShoppingSheet>}
    {editing && <ShoppingSheet open title={v8 ? <PrivateText>{editing.title || 'Shopping item'}</PrivateText> : editing.title || 'Shopping item'}
      onClose={() => { if (!action.busy) setEditing(null); }} {...sheetStyle}>
      <div className="money-stack">{v8 && <DecisionVerdictBanner value={verdict} priceSlot="shopping-list" priceAction={checkPrice}/>}
        {action.error && <MoneyError>{action.error}</MoneyError>}
        {!v8 && checkPrice}
        <div className="money-actions"><Button variant="primary" loading={action.busy} onClick={() => void update(editing, 'mark_bought')}>Mark bought</Button><Button disabled={action.busy} onClick={() => void update(editing, 'remove')}>Remove from list</Button></div>
      </div>
    </ShoppingSheet>}
  </div>;
}
