import {afterEach, beforeEach, expect, it} from 'vitest';
import {getDemoMoneyApi, getMoneyApi, makeMoneyCommand, todayCardFromSnapshot} from '../../../src/data/money';
import {createDemoMoneyApi} from '../../../src/data/money/demo';
import {demoTodayNeedsYou} from '../../../src/data/demo/todayNeedsYou';
import {markTodayBillPaid} from '../../../src/features/home/v7/todayNeedsYouActions';

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/?demo=stress');
  getDemoMoneyApi();
  window.history.replaceState({}, '', '/?demo=1');
});
afterEach(() => {sessionStorage.clear(); window.history.replaceState({}, '', '/');});

async function currentBill() {
  const snapshot = await getMoneyApi().snapshot();
  const projection = demoTodayNeedsYou(false, snapshot, false, new Date(snapshot.asOf));
  return projection.bills[0];
}

it('updates the shared Money ledger, Today card and persisted demo through Mark paid and Undo', async () => {
  const api = getMoneyApi(), bill = await currentBill();
  expect(bill).toBeDefined();
  const before = await api.snapshot();
  const undo = await markTodayBillPaid(bill);
  const paid = await getMoneyApi().snapshot();
  expect(paid.obligations.find(row => row.id === bill.id)).toMatchObject({status: 'paid', version: bill.version + 1});
  expect(demoTodayNeedsYou(false, paid, false, new Date(paid.asOf)).bills.some(row => row.id === bill.id)).toBe(false);
  expect(todayCardFromSnapshot(paid).urgent?.label).not.toBe(bill.label);
  expect(JSON.parse(await api.exportAll()).obligations.find((row: {id: string}) => row.id === bill.id).status).toBe('paid');
  await undo();
  const restored = await getMoneyApi().snapshot();
  expect(getMoneyApi()).toBe(api);
  expect(restored.obligations.find(row => row.id === bill.id)).toMatchObject({status: 'scheduled', version: bill.version + 2});
  expect(todayCardFromSnapshot(restored).urgent).toEqual(todayCardFromSnapshot(before).urgent);
  expect(demoTodayNeedsYou(false, restored, false, new Date(restored.asOf)).bills.some(row => row.id === bill.id)).toBe(true);
  expect((await createDemoMoneyApi({profile: 'default', storage: sessionStorage}).snapshot()).obligations).toEqual(restored.obligations);
  await undo();
  expect((await api.snapshot()).obligations).toEqual(restored.obligations);
});

it('preserves other Money edits and the next command receipt when undoing the selected bill', async () => {
  const api = getMoneyApi(), bill = await currentBill();
  const undo = await markTodayBillPaid(bill);
  const other = (await api.snapshot()).obligations.find(row => row.id !== bill.id)!;
  const edit = makeMoneyCommand('money_obligations', 'update', {label: 'Updated other bill'}, other.id, other.version);
  const receipt = await api.command(edit);
  expect(receipt.status).toBe('applied');
  await undo();
  expect((await api.snapshot()).obligations.find(row => row.id === other.id)).toMatchObject({label: 'Updated other bill', version: other.version + 1});
  expect(await api.command(edit)).toEqual(receipt);
});

it('rejects a stale Undo instead of overwriting a newer edit to the paid bill', async () => {
  const api = getMoneyApi(), bill = await currentBill();
  const undo = await markTodayBillPaid(bill);
  await api.command(makeMoneyCommand('money_obligations', 'update', {label: 'Corrected bill'}, bill.id, bill.version + 1));
  await expect(undo()).rejects.toThrow('changed');
  expect((await api.snapshot()).obligations.find(row => row.id === bill.id)).toMatchObject({status: 'paid', label: 'Corrected bill', version: bill.version + 2});
});

it('does not apply an old demo Undo after the profile changes', async () => {
  const api = getMoneyApi(), bill = await currentBill();
  const undo = await markTodayBillPaid(bill);
  window.history.replaceState({}, '', '/?demo=stress');
  await expect(undo()).rejects.toThrow('changed');
  expect((await api.snapshot()).obligations.find(row => row.id === bill.id)?.status).toBe('paid');
  expect((await getMoneyApi().snapshot()).obligations.find(row => row.id === bill.id)?.status).toBe('scheduled');
});
