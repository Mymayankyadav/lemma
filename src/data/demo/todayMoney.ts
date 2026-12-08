import {createDemoMoneyApi} from '../money/demo';
import type {MoneyApi, MoneySnapshot, Obligation} from '../money/contract';
import {makeMoneyCommand} from '../money/value';
import {getDemoProfile} from '../mode';
import type {TodayNeedsYou} from '../types';

type SavedDemo = {state: MoneySnapshot; [key: string]: unknown};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const changed = () => new Error('The bill has changed.');

/** Operate on Money's shared synthetic ledger, including its forecast and saved
 * receipts. Live records use Money commands and the audited SQL inverse instead. */
export async function markDemoTodayBillPaid(api: MoneyApi, item: TodayNeedsYou['bills'][number], current: () => boolean) {
  const profile = getDemoProfile(), key = `lemma.money-demo.v1:${profile}`;
  if (api.mode !== 'demo' || !current()) throw changed();
  const before = (await api.snapshot()).obligations.find(bill => bill.id === item.id);
  if (!current() || !before || before.status !== 'scheduled' || before.version !== item.version) throw changed();
  const receipt = await api.command(makeMoneyCommand('money_obligations', 'mark_paid', {}, item.id, item.version));
  const version = receipt.changed.find(row => row.resource === 'money_obligations' && row.id === item.id)?.version;
  if (receipt.status !== 'applied' || version !== item.version + 1) throw changed();
  const paid: Obligation = {...before, status: 'paid', version};
  let undone = false;

  return async () => {
    if (!current() || api.mode !== 'demo' || getDemoProfile() !== profile) throw changed();
    if (undone) return;
    // The demo engine has no public inverse command. Rehydrate the complete
    // existing v1 envelope, changing this receipt's bill only. Its factory owns
    // recomputation, validation and the next version; other records and receipts
    // stay intact. Replace methods on the shared API so Bills and Today agree.
    const original = sessionStorage.getItem(key);
    const saved = original ? JSON.parse(original) as SavedDemo : null;
    const command = api.command;
    if (!saved?.state || !same(saved.state, await api.snapshot()) || !current()) throw changed();
    const bill = saved.state.obligations.find(row => row.id === item.id);
    if (!bill || !same(bill, paid)) throw changed();
    bill.status = 'scheduled';
    let staged = JSON.stringify(saved), committed = false;
    const storage = {
      getItem: (name: string) => name === key ? staged : sessionStorage.getItem(name),
      setItem: (name: string, value: string) => {
        if (committed) sessionStorage.setItem(name, value);
        else if (name === key) staged = value;
      },
    };
    const replacement = createDemoMoneyApi({profile, firstUse: profile === 'first-use', storage});
    const restored = await replacement.command(makeMoneyCommand('money_obligations', 'update', {}, item.id, version));
    if (restored.status !== 'applied' || !current() || api.command !== command || sessionStorage.getItem(key) !== original) throw changed();
    sessionStorage.setItem(key, staged);
    if (sessionStorage.getItem(key) !== staged) throw changed();
    committed = true;
    Object.assign(api, replacement);
    undone = true;
  };
}
