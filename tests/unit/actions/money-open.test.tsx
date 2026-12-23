import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, useLocation} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {Bills} from '../../../src/features/money/Commitments';
import {MoneyPrivacyProvider} from '../../../src/features/money/components';
import {SnackbarProvider} from '../../../src/ui/v8';
import {moneyScreenFixture} from '../../fixtures/os-f6-money';

const original = location.href;
const demo = sessionStorage.getItem('lemma.demo');
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); });
afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, '', original);
  if (demo === null) sessionStorage.removeItem('lemma.demo');
  else sessionStorage.setItem('lemma.demo', demo);
});

for (const flag of [true,false]) it('opens the existing bill editor once only when lineLook is on ('+flag+')', async () => {
  history.replaceState(null,'','/?demo=1&flags=v8Look,v12Look,money'+(flag ? ',lineLook' : ''));
  const snapshot = moneyScreenFixture();
  const bill = snapshot.obligations[0];
  bill.status = 'paid';
  let state: unknown;
  function Location() {
    state = useLocation().state;
    return null;
  }
  const client = new QueryClient();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const request = {lineBillId:bill.id,source:'test'};
  try {
    await act(async () => root.render(<QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[{pathname:'/money/bills',state:request}]}>
        <Location/>
        <SnackbarProvider><MoneyPrivacyProvider blur={false}><Bills snapshot={snapshot}/></MoneyPrivacyProvider></SnackbarProvider>
      </MemoryRouter>
    </QueryClientProvider>));
    expect(state).toEqual(flag ? {source:'test'} : request);
    expect(document.querySelector<HTMLInputElement>('input[name="label"]')?.value).toBe(flag ? bill.label : undefined);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});
