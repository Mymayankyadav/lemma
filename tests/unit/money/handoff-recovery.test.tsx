import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { authOwner, publishAuth } from '../../../src/data/authBoundary';
import { publishDeviceSessionChange } from '../../../src/data/deviceSession';
import type { MoneyCommand, MoneyReceipt, MoneySnapshot, ProofCard } from '../../../src/data/money/contract';
import type { ExecutionLookup, ExecutionRecord } from '../../../src/data/money/execution-record';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { moneyFact } from '../../../src/data/money/value';
import { PaymentHandoff } from '../../../src/features/money/Execution';
import { KiteBasket } from '../../../src/features/money/KiteBasket';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';

const fixture = vi.hoisted(() => ({
  api: { command: vi.fn(), executionStatus: vi.fn(), kitePublicKey: vi.fn() },
  unlock: vi.fn(), openUpi: vi.fn(),
  deviceSession: null as { ownerId: string; sessionId: string } | null,
}));
vi.mock('../../../src/data/deviceSession', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data/deviceSession')>(),
  readDeviceSession: () => fixture.deviceSession,
}));
vi.mock('../../../src/data/money', () => ({ getMoneyApi: () => fixture.api }));
vi.mock('../../../src/platform/native', () => ({ isNative: () => true }));
vi.mock('../../../src/platform/money', () => ({ unlockMoney: fixture.unlock, openMoneyUpi: fixture.openUpi }));

const owner = 'device-owner';
const decisionId = 'e0300000-0000-0000-0000-000000000001';
const planId = 'e0300000-0000-0000-0000-000000000002';
const executionId = 'e0300000-0000-0000-0000-000000000003';

function purchaseFixture(channel: ExecutionRecord['channel']) {
  const snapshot = buildMoneyPersona();
  const asOf = new Date().toISOString(), expiresAt = new Date(Date.now() + 120_000).toISOString();
  const proof: ProofCard = {
    id: decisionId, version: 2, code: 'D-1', kind: channel === 'kite_basket' ? 'rebalance' : 'purchase',
    status: 'chosen', verdict: 'buy', title: 'Fixture purchase', summary: 'Fixture checks passed', amountMinor: 45_000,
    currency: 'INR', asOf, watermark: snapshot.watermark, expiresAt, grade: 'confirmed',
    options: [{ key: 'buy', label: 'Buy', amountMinor: 45_000, feasible: true, reasons: [], utility: null }],
    facts: [], rules: [], assumptions: [], questions: [], chosenKey: 'buy', evidenceIds: [],
  };
  const record: ExecutionRecord = {
    id: executionId, version: 1, channel, decisionId, status: 'prepared', createdAt: asOf, expiresAt,
    ...(channel === 'kite_basket' ? { planId } : {}),
  };
  const live: MoneySnapshot = {
    ...snapshot, mode: 'live', decisions: [proof], safeToSpend: moneyFact(100_000, asOf, 'confirmed'),
    investPlans: [{ id: planId, version: 2, watermark: snapshot.watermark, kind: 'rebalance', status: 'accepted', createdAt: asOf,
      legs: [{ symbol: 'FIXTURE', exchange: 'NSE', side: 'BUY', quantity: 1, priceMinor: 45_000 }] }],
  };
  return { live, record };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  publishAuth({ id: owner });
  fixture.deviceSession = { ownerId: owner, sessionId: 'initial-session' };
  fixture.unlock.mockResolvedValue(undefined);
  fixture.api.kitePublicKey.mockResolvedValue('FixtureKey123');
});
afterEach(() => {
  publishAuth(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mountedHandoff(channel: ExecutionRecord['channel']) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host), query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const render = (snapshot: MoneySnapshot, key = 'initial') => act(async () => {
    root.render(<QueryClientProvider client={query}><MemoryRouter><MoneyPrivacyProvider blur={false}>
      {channel === 'kite_basket' ? <KiteBasket key={key} snapshot={snapshot} id={planId}/> :
        <PaymentHandoff key={key} snapshot={snapshot} id={decisionId}/>}
    </MoneyPrivacyProvider></MemoryRouter></QueryClientProvider>);
  });
  return { host, query, render, async close() { await act(async () => root.unmount()); query.clear(); host.remove(); } };
}

function button(host: HTMLElement, label: string) {
  return [...host.querySelectorAll('button')].find(node => node.textContent?.trim().startsWith(label));
}
async function assertView(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    assertion();
  });
}

it.each(['upi_intent', 'kite_basket'] as const)('resolves a committed %s handoff after the client loses its response', async channel => {
  const { live, record } = purchaseFixture(channel);
  const { host, query, render, close } = mountedHandoff(channel);
  const lookup: ExecutionLookup = channel === 'kite_basket' ? { planId } : { decisionId };
  let committed: ExecutionRecord | null = null, statusAvailable = true;
  fixture.api.executionStatus.mockImplementation(async key => {
    expect(key).toEqual(lookup);
    if (!statusAvailable) throw new Error('Offline');
    return committed ?? record;
  });
  fixture.api.command.mockImplementation(async (command: MoneyCommand) => {
    expect(command).toMatchObject({ resource: 'money_executions', operation: 'handoff',
      expectedVersion: 1, target: { id: executionId } });
    committed = { ...record, status: 'handed_off', version: 2, handedOffAt: new Date().toISOString() };
    statusAvailable = false;
    throw new Error('Connection lost after commit');
  });
  try {
    await render(live);
    await assertView(() => expect(button(host, 'Confirm on this device')?.disabled).toBe(false));
    await act(async () => button(host, 'Confirm on this device')!.click());
    await assertView(() => expect(host.textContent).toContain('Could not confirm the handoff status'));
    expect(committed).toMatchObject({ id: executionId, status: 'handed_off', version: 2 });
    expect(button(host, 'Confirm on this device')).toBeUndefined();
    statusAvailable = true;
    await act(async () => button(host, 'Retry')!.click());
    await assertView(() => expect(host.textContent).toContain('Handoff already recorded'));
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/money/executions/' + executionId);
    expect(host.querySelector('form[action*="kite.zerodha"]')).toBeNull();
    expect(fixture.openUpi).not.toHaveBeenCalled();
    await act(async () => query.clear());
    await render({ ...live, decisions: [], investPlans: [] }, 'reload');
    await assertView(() => expect(host.textContent).toContain('Handoff already recorded'));
    expect(button(host, 'Confirm on this device')).toBeUndefined();
    expect(fixture.api.command).toHaveBeenCalledTimes(1);
    expect(fixture.unlock).toHaveBeenCalledTimes(1);
  } finally { await close(); }
});

it('never opens a UPI intent again when the device launch itself loses its response', async () => {
  const { live, record } = purchaseFixture('upi_intent');
  const { host, render, close } = mountedHandoff('upi_intent');
  let stored = record;
  fixture.api.executionStatus.mockImplementation(async () => stored);
  fixture.api.command.mockImplementation(async (command: MoneyCommand): Promise<MoneyReceipt> => {
    stored = { ...record, status: 'handed_off', version: 2, handedOffAt: new Date().toISOString() };
    return { status: 'applied', operationId: command.operationId, actionNo: 1, changed: [], conflict: null,
      result: { channel: 'upi_intent', vpa: 'fixture@okbank', payeeLabel: 'Fixture recipient', reference: 'LM00000000000001', amountMinor: 45_000 } };
  });
  fixture.openUpi.mockRejectedValue(new Error('Device response lost after launch'));
  try {
    await render(live);
    await assertView(() => expect(button(host, 'Confirm on this device')?.disabled).toBe(false));
    await act(async () => button(host, 'Confirm on this device')!.click());
    await assertView(() => expect(host.textContent).toContain('Handoff already recorded'));
    expect(button(host, 'Confirm on this device')).toBeUndefined();
    expect(fixture.openUpi).toHaveBeenCalledTimes(1);
    expect(fixture.api.command).toHaveBeenCalledTimes(1);
  } finally { await close(); }
});

it.each(['upi_intent', 'kite_basket'] as const)('abandons a %s confirmation when the device account switches', async channel => {
  const { live, record } = purchaseFixture(channel);
  const { host, render, close } = mountedHandoff(channel);
  let finishUnlock!: () => void;
  fixture.unlock.mockReturnValue(new Promise<void>(resolve => { finishUnlock = resolve; }));
  fixture.api.executionStatus.mockImplementation(async () => authOwner() === owner ? record : null);
  try {
    await render(live);
    await assertView(() => expect(button(host, 'Confirm on this device')?.disabled).toBe(false));
    await act(async () => button(host, 'Confirm on this device')!.click());
    await assertView(() => expect(fixture.unlock).toHaveBeenCalledTimes(1));
    await act(async () => {
      publishAuth({ id: 'another-owner' });
      finishUnlock();
    });
    expect(fixture.api.command).not.toHaveBeenCalled();
    expect(fixture.openUpi).not.toHaveBeenCalled();
    expect(host.querySelector('form[action*="kite.zerodha"]')).toBeNull();
  } finally { await close(); }
});

it.each(['upi_intent', 'kite_basket'] as const)('requires new device confirmation after the same owner replaces their %s session', async channel => {
  const { live, record } = purchaseFixture(channel);
  const { host, render, close } = mountedHandoff(channel);
  let finishUnlock!: () => void;
  fixture.unlock.mockReturnValueOnce(new Promise<void>(resolve => { finishUnlock = resolve; }));
  fixture.api.executionStatus.mockResolvedValue(record);
  try {
    await render(live);
    await assertView(() => expect(button(host, 'Confirm on this device')?.disabled).toBe(false));
    await act(async () => button(host, 'Confirm on this device')!.click());
    await assertView(() => expect(fixture.unlock).toHaveBeenCalledTimes(1));
    await act(async () => {
      fixture.deviceSession = { ownerId: owner, sessionId: 'replacement-session' };
      publishDeviceSessionChange();
      finishUnlock();
    });
    expect(authOwner()).toBe(owner);
    expect(fixture.api.command).not.toHaveBeenCalled();
    expect(fixture.openUpi).not.toHaveBeenCalled();
    expect(host.querySelector('form[action*="kite.zerodha"]')).toBeNull();
    await assertView(() => expect(button(host, 'Confirm on this device')?.disabled).toBe(false));
  } finally { await close(); }
});

it.each(['upi_intent', 'kite_basket'] as const)('shows %s status instead of launching after device confirmation has expired', async channel => {
  let now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const { live, record } = purchaseFixture(channel);
  const { host, render, close } = mountedHandoff(channel);
  let stored = record;
  fixture.api.executionStatus.mockImplementation(async () => stored);
  fixture.api.command.mockImplementation(async (command: MoneyCommand): Promise<MoneyReceipt> => {
    stored = { ...record, status: 'handed_off', version: 2, handedOffAt: new Date(now).toISOString() };
    now += 30_001;
    return { status: 'applied', operationId: command.operationId, actionNo: 1, changed: [], conflict: null,
      result: channel === 'upi_intent'
        ? { channel, reference: 'LM00000000000001', amountMinor: 45_000, vpa: 'fixture@okbank', payeeLabel: 'Fixture recipient' }
        : { channel, reference: 'LM00000000000001', orders: [{ tradingsymbol: 'FIXTURE', exchange: 'NSE', transaction_type: 'BUY', quantity: 1, price: 450, order_type: 'LIMIT', product: 'CNC' }] } };
  });
  try {
    await render(live);
    await assertView(() => expect(button(host, 'Confirm on this device')?.disabled).toBe(false));
    await act(async () => button(host, 'Confirm on this device')!.click());
    await assertView(() => expect(host.textContent).toContain('Handoff already recorded'));
    expect(fixture.openUpi).not.toHaveBeenCalled();
    expect(host.querySelector('form[action*="kite.zerodha"]')).toBeNull();
    expect(fixture.api.command).toHaveBeenCalledTimes(1);
  } finally { await close(); }
});
