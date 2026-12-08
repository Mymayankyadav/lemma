import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../src/data/authBoundary';
import {applyLifeRowAction} from '../../src/data/life/rowActions';
import {exampleLifeToday, lifeTodayRows, type LifeTodaySummary} from '../../src/data/life/today';
import {readTodayDeliveryPin, setTodayDeliveryPin} from '../../src/data/life/todayDelivery';

const {rpc} = vi.hoisted(() => ({rpc: vi.fn()}));
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({rpc})}));

const demoRow = {kind: 'mail', id: 'delivery'} as const;
const liveRow = {kind: 'activity', id: '57140000-0000-4000-8000-000000000002'} as const;
const deliveryDetail = () => exampleLifeToday().rows.find(row => row.kind === 'delivery')?.detail;

beforeEach(() => {
  history.replaceState(null, '', '/?demo=1&flags=v8Look');
  rpc.mockReset();
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
  publishAuth(null);
});

describe('Today delivery selection', () => {
  it('follows an indexed delivery in the demo Today model until the selection is off or the row is Done', async () => {
    expect(deliveryDetail()).toBe('On the way');
    await setTodayDeliveryPin(true, demoRow, true);
    expect(await readTodayDeliveryPin(true, demoRow)).toBe(true);
    expect(deliveryDetail()).toBe('Following delivery');

    const receipt = await applyLifeRowAction(true, demoRow, {type: 'done'});
    expect(deliveryDetail()).toBe('On the way');
    await receipt.undo();
    expect(deliveryDetail()).toBe('Following delivery');

    await setTodayDeliveryPin(true, demoRow, false);
    expect(await readTodayDeliveryPin(true, demoRow)).toBe(false);
    expect(deliveryDetail()).toBe('On the way');
  });

  it('keeps a demo selection in its profile and leaves flag-off Today behavior unchanged', async () => {
    await setTodayDeliveryPin(true, demoRow, true);
    history.replaceState(null, '', '/?demo=first-use&flags=v8Look');
    expect(await readTodayDeliveryPin(true, demoRow)).toBe(false);
    expect(deliveryDetail()).toBe('On the way');

    history.replaceState(null, '', '/?demo=1&flags=-v8Look');
    expect(deliveryDetail()).toBe('On the way');
  });

  it('uses a live followed delivery only with v8Look and avoids a duplicate indexed mail highlight', () => {
    const summary: LifeTodaySummary = {rows: [
      {id: 'latest', kind: 'delivery', title: 'Newer ordinary delivery', detail: 'On the way', at: null, minutes: null},
      {id: 'seminar', kind: 'seminar', title: 'Seminar', detail: '', at: null, minutes: null},
      {id: 'parcel', kind: 'mail', title: 'Notebook parcel', detail: '', at: null, minutes: null},
      {id: 'sleep', kind: 'sleep', title: 'Sleep', detail: '', at: null, minutes: 420},
    ], followed_delivery: {id: 'parcel', kind: 'delivery', title: 'Notebook parcel', detail: 'Following delivery', at: null, minutes: null}};

    expect(lifeTodayRows(summary).map(row => row.id)).toEqual(['parcel', 'seminar', 'sleep']);
    expect(lifeTodayRows(summary)[0]).toBe(summary.followed_delivery);
    history.replaceState(null, '', '/?demo=0&flags=-v8Look');
    expect(lifeTodayRows(summary)).toBe(summary.rows);
  });

  it('reads and sets the live selection without accepting an owner argument', async () => {
    publishAuth({id: 'delivery-owner'});
    rpc.mockResolvedValueOnce({data: false, error: null}).mockResolvedValueOnce({data: true, error: null});
    expect(await readTodayDeliveryPin(false, liveRow)).toBe(false);
    expect(await setTodayDeliveryPin(false, liveRow, true)).toBe(true);
    expect(rpc.mock.calls).toEqual([
      ['life_today_delivery_pin', {p_kind: liveRow.kind, p_id: liveRow.id}],
      ['life_set_today_delivery_pin', {p_kind: liveRow.kind, p_id: liveRow.id, p_enabled: true}],
    ]);
  });

  it('discards a live write acknowledgement after the signed-in account changes', async () => {
    publishAuth({id: 'delivery-owner'});
    let resolve!: (value: {data: boolean; error: null}) => void;
    rpc.mockReturnValueOnce(new Promise(result => {resolve = result;}));
    const save = setTodayDeliveryPin(false, liveRow, true);
    publishAuth({id: 'other-owner'});
    resolve({data: true, error: null});
    await expect(save).rejects.toThrow('signed-in account changed');
  });
});
