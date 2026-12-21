import type { MoneySnapshot } from './contract';

// One built-in instance per kind. Only these identifiers and presentation choices
// cross the storage boundary. A removed card retains its settings, never its data.
export const widgetIds = ['available', 'spending', 'inventory', 'investments', 'deposits', 'bills', 'accounts'] as const;
export type WidgetId = typeof widgetIds[number];
export type Density = 'compact' | 'detailed';
export interface Layout {
  version: 1;
  revision: number;
  order: WidgetId[];
  display: Partial<Record<WidgetId, Density>>;
}
export interface LayoutState {
  layout: Layout;
  raw: string | null;
  writable: boolean;
}

export function enabledWidgets(invest: boolean, supplies: boolean) {
  return widgetIds.filter(id => (id !== 'inventory' || supplies) && (id !== 'investments' || invest));
}

export function defaultLayout(snapshot: MoneySnapshot, enabled: readonly WidgetId[]): Layout {
  const active = snapshot.accounts.filter(account => !account.archived);
  const present: Record<WidgetId, boolean> = {
    available: active.some(account => account.includeInAvailable && account.liquidity === 'instant'),
    spending: snapshot.entries.some(entry => entry.kind === 'expense' && entry.status === 'posted'),
    inventory: snapshot.supplies.some(item => !item.archived),
    investments: snapshot.holdings.some(holding => holding.kind !== 'fd'),
    // The deposit tile opens Accounts. A holding alone cannot populate that page.
    deposits: active.some(account => account.kind === 'fd' || account.kind === 'rd'),
    bills: snapshot.obligations.some(row => row.kind !== 'income' && row.status === 'scheduled'),
    accounts: active.length > 0,
  };
  return { version: 1, revision: 0, order: enabled.filter(id => present[id]).slice(0, 3), display: {} };
}

const isId = (value: unknown): value is WidgetId => widgetIds.some(id => id === value);

function decode(raw: string): Layout | undefined {
  const record: unknown = JSON.parse(raw);
  if (!record || typeof record !== 'object' || Array.isArray(record)) return;
  const item = record as Partial<Layout>;
  if (Object.keys(item).some(key => !['version', 'revision', 'order', 'display'].includes(key)) ||
      item.version !== 1 || typeof item.revision !== 'number' || !Number.isSafeInteger(item.revision) || item.revision < 0 ||
      !Array.isArray(item.order) || !item.order.every(isId) || new Set(item.order).size !== item.order.length ||
      !item.display || typeof item.display !== 'object' || Array.isArray(item.display) ||
      !Object.entries(item.display).every(([id, value]) => isId(id) && (value === 'compact' || value === 'detailed'))) return;
  return { version: 1, revision: item.revision, order: item.order, display: item.display };
}

type DeviceStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const key = (owner: string) => 'lemma.money.layout.' + encodeURIComponent(owner);
export function readLayout(owner: string | null, fallback: Layout, store?: DeviceStore): LayoutState {
  const unavailable = { layout: fallback, raw: null, writable: false };
  if (!owner) return unavailable;
  try {
    const raw = (store ?? localStorage).getItem(key(owner));
    if (raw === null) return { layout: fallback, raw, writable: true };
    const layout = decode(raw);
    return layout ? { layout, raw, writable: true } : unavailable;
  } catch { return unavailable; }
}

export function saveLayout(owner: string | null, current: LayoutState, draft: Layout, store?: DeviceStore): LayoutState {
  if (!owner || !current.writable) throw Error('Layout unavailable');
  const device = store ?? localStorage;
  const raw = JSON.stringify({ ...draft, revision: current.layout.revision + 1 });
  const layout = decode(raw);
  if (!layout || device.getItem(key(owner)) !== current.raw) throw Error('Layout changed');
  device.setItem(key(owner), raw);
  return { layout, raw, writable: true };
}

export function undoLayout(owner: string | null, saved: LayoutState, previous: LayoutState, store?: DeviceStore) {
  if (!owner || !previous.writable || !saved.writable) throw Error('Layout unavailable');
  const device = store ?? localStorage;
  if (device.getItem(key(owner)) !== saved.raw) throw Error('Layout changed');
  if (previous.raw === null) device.removeItem(key(owner));
  else device.setItem(key(owner), previous.raw);
}

export function moveWidget(layout: Layout, id: WidgetId, delta: -1 | 1, enabled: readonly WidgetId[]): Layout {
  const visible = layout.order.filter(item => enabled.includes(item));
  const index = visible.indexOf(id), other = visible[index + delta];
  if (index < 0 || !other) return layout;
  return { ...layout, order: layout.order.map(item => item === other ? id : item === id ? other : item) };
}

export function toggleWidget(layout: Layout, id: WidgetId): Layout {
  return { ...layout, order: layout.order.includes(id) ? layout.order.filter(item => item !== id) : [...layout.order, id] };
}
