import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, expect, it, vi} from 'vitest';
import {setMoneyApiForTests} from '../../../src/data/money';
import {createDemoMoneyApi} from '../../../src/data/money/demo';
import {moneyId} from '../../../src/data/money/persona';
import {LogSpend} from '../../../src/features/money/Spend';
import {MoneyPrivacyProvider} from '../../../src/features/money/components';
import {SnackbarProvider} from '../../../src/ui/v8';
import {moneyScreenFixture} from '../../fixtures/os-f6-money';

const read = vi.hoisted(() => ({single: vi.fn(), eq: vi.fn(), select: vi.fn(), current: vi.fn()}));
vi.mock('../../../src/data/money/session', () => ({getMoneyOwnerSession: async () => ({owner: 'owner', assertCurrent: read.current,
  client: {from: () => ({select: read.select})}})}));
afterEach(() => {setMoneyApiForTests(); vi.unstubAllGlobals();});

it('reads complete owner classification before submitting a merchant-only edit of a live split entry', async () => {
  const snapshot = moneyScreenFixture(); snapshot.mode = 'live';
  const row = {...snapshot.entries.find(entry => entry.kind === 'expense')!, amountMinor: -12000,
    classificationId: moneyId(831), classificationVersion: 7, categoryId: snapshot.categories[0].id,
    splits: [{categoryId: snapshot.categories[0].id, amountMinor: 7000}, {categoryId: snapshot.categories[1].id, amountMinor: 5000}]};
  const complete = [{categoryId: row.categoryId, amountBaseMinor: 7000, noteText: 'First note', tags: ['first']},
    {categoryId: snapshot.categories[1].id, amountBaseMinor: 5000, noteText: 'Second note', tags: ['second']}];
  const query = {eq: read.eq, single: read.single};
  read.select.mockReturnValue(query); read.eq.mockReturnValue(query);
  read.single.mockResolvedValue({data: {id: row.classificationId, version: 7, splits: complete}, error: null});
  const api = createDemoMoneyApi(), saved = vi.fn();
  const sent = vi.spyOn(api, 'command').mockImplementation(async command => ({operationId: command.operationId, status: 'applied', changed: [], actionNo: null, conflict: null}));
  setMoneyApiForTests(api);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider><MoneyPrivacyProvider blur={false}>
      <LogSpend snapshot={snapshot} replace={row} sheet onClose={() => {}} onSaved={saved}/>
    </MoneyPrivacyProvider></SnackbarProvider></MemoryRouter></QueryClientProvider>));
    await act(async () => {
      for (const [name, value] of [['merchantText', 'Updated merchant'], ['reasonText', 'Correct merchant name']]) {
        const input = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', {bubbles: true}));
      }
    });
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Replace')!.click());
    expect(read.select).toHaveBeenCalledWith('id,version,splits');
    expect(read.eq).toHaveBeenCalledWith('user_id', 'owner');
    expect(read.eq).toHaveBeenCalledWith('id', row.classificationId);
    expect(read.current).toHaveBeenCalled();
    expect(sent).toHaveBeenCalledOnce();
    expect(sent.mock.calls[0][0]).toMatchObject({resource: 'money_entries', operation: 'replace', patch: {
      merchantText: 'Updated merchant', categoryId: null, splits: complete,
    }});
    expect(saved).toHaveBeenCalled();
  } finally {await act(async () => root.unmount()); client.clear(); host.remove();}
});
