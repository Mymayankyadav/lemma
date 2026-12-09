import {createDemoMoneyApi} from '../money/demo';
import type {MoneyApi, MoneySnapshot, Obligation} from '../money/contract';
import {makeMoneyCommand} from '../money/value';
import {getDemoProfile} from '../mode';
import type {TodayNeedsYou} from '../types';

type SavedDemo = {state: MoneySnapshot; [key: string]: unknown};
type Backing = {profile: string; serialized: string; command: MoneyApi['command']};
const backings = new WeakMap<MoneyApi, Backing>();
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const changed = () => new Error('The bill has changed.');

async function checkpoint(api: MoneyApi, profile: string, key: string, current: () => boolean) {
  const backing = backings.get(api);
  if (backing?.profile === profile && backing.command === api.command) return backing.serialized;
  const command = api.command, preferences = await api.preferences();
  if (!current() || command !== api.command) throw changed();
  // Re-saving the unchanged preference asks the engine to serialize its whole
  // envelope, including receipts and metadata that snapshot/export omit. A
  // harmless extra field proves that save succeeded even when storage throws
  // internally; the factory ignores it if a tab closes during this checkpoint.
  const original = sessionStorage.getItem(key);
  const marker = JSON.stringify({...(original ? JSON.parse(original) : {}), todayCheckpoint: crypto.randomUUID()});
  sessionStorage.setItem(key, marker);
  try {
    await api.preferences(preferences.enabled);
    const saved = sessionStorage.getItem(key);
    if (!saved || saved === marker || !current() || command !== api.command) throw changed();
    return saved;
  } catch (error) {
    try {
      if (sessionStorage.getItem(key) === marker) {
        if (original === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, original);
      }
    } catch { /* The marker preserves the previous valid envelope. */ }
    throw error;
  }
}

/** Stage a complete engine state and keep all its later writes in memory first.
 * This matches Money's usable-in-memory contract when browser storage fills. */
function stage(api: MoneyApi, profile: string, key: string, serialized: string) {
  let committed = false;
  const backing: Backing = {profile, serialized, command: api.command};
  const replacement = createDemoMoneyApi({profile, firstUse: profile === 'first-use', storage: {
    getItem: name => name === key ? backing.serialized : null,
    setItem: (name, value) => {
      if (name !== key) return;
      backing.serialized = value;
      if (committed) {
        try { sessionStorage.setItem(key, value); } catch { /* Memory is authoritative. */ }
      }
    },
  }});
  backing.command = replacement.command;
  return {replacement, commit: (requireStorage: boolean) => {
    try {
      sessionStorage.setItem(key, backing.serialized);
      if (requireStorage && sessionStorage.getItem(key) !== backing.serialized) throw changed();
    } catch (error) { if (requireStorage) throw error; }
    Object.assign(api, replacement);
    backings.set(api, backing);
    committed = true;
  }};
}

/** Operate on Money's shared synthetic ledger, including its forecast and saved
 * receipts. Live records use Money commands and the audited SQL inverse instead. */
export async function markDemoTodayBillPaid(api: MoneyApi, item: TodayNeedsYou['bills'][number], current: () => boolean) {
  const profile = getDemoProfile(), key = `lemma.money-demo.v1:${profile}`;
  if (api.mode !== 'demo' || !current()) throw changed();
  const original = await checkpoint(api, profile, key, current), command = api.command;
  const saved = JSON.parse(original) as SavedDemo;
  if (!saved.state || !same(saved.state, await api.snapshot())) throw changed();
  const before = saved.state.obligations.find(bill => bill.id === item.id);
  if (!current() || !before || before.status !== 'scheduled' || before.version !== item.version) throw changed();
  const payment = stage(api, profile, key, original);
  const receipt = await payment.replacement.command(makeMoneyCommand('money_obligations', 'mark_paid', {}, item.id, item.version));
  const version = receipt.changed.find(row => row.resource === 'money_obligations' && row.id === item.id)?.version;
  const backing = backings.get(api);
  if (receipt.status !== 'applied' || version !== item.version + 1 || !current() || command !== api.command ||
    (backing?.serialized ?? sessionStorage.getItem(key)) !== original) throw changed();
  payment.commit(!backing);
  const paid: Obligation = {...before, status: 'paid', version};
  let undone = false;

  return async () => {
    if (!current() || api.mode !== 'demo' || getDemoProfile() !== profile) throw changed();
    if (undone) return;
    // The demo engine has no public inverse command. Rehydrate the complete
    // existing v1 envelope, changing this receipt's bill only. Its factory owns
    // recomputation, validation and the next version; other records and receipts
    // stay intact. Replace methods on the shared API so Bills and Today agree.
    const backing = backings.get(api);
    const original = backing?.serialized;
    const saved = original ? JSON.parse(original) as SavedDemo : null;
    const command = api.command;
    if (!backing || backing.command !== command || !saved?.state || !same(saved.state, await api.snapshot()) || !current()) throw changed();
    const bill = saved.state.obligations.find(row => row.id === item.id);
    if (!bill || !same(bill, paid)) throw changed();
    bill.status = 'scheduled';
    const inverse = stage(api, profile, key, JSON.stringify(saved));
    const restored = await inverse.replacement.command(makeMoneyCommand('money_obligations', 'update', {}, item.id, version));
    if (restored.status !== 'applied' || !current() || api.command !== command || backing.serialized !== original) throw changed();
    inverse.commit(false);
    undone = true;
  };
}
