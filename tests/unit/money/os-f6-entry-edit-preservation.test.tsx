import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {setMoneyApiForTests} from '../../../src/data/money';
import {createDemoMoneyApi} from '../../../src/data/money/demo';
import {moneyId} from '../../../src/data/money/persona';
import {EntryDetail, LogSpend, SplitEditor} from '../../../src/features/money/Spend';
import {MoneySnackbarProvider} from '../../../src/features/money/actions';
import {MoneyPrivacyProvider} from '../../../src/features/money/components';
import {uncategorisedCategoryId} from '../../../src/features/money/reviewClassification';
import {SnackbarProvider} from '../../../src/ui/v8';
import {moneyScreenFixture} from '../../fixtures/os-f6-money';

const read = vi.hoisted(() => ({single: vi.fn(), maybeSingle: vi.fn(), eq: vi.fn(), select: vi.fn(), current: vi.fn(),
  noteSelect: vi.fn(), noteEq: vi.fn(), noteSingle: vi.fn()}));
vi.mock('../../../src/data/money/session', () => ({getMoneyOwnerSession: async () => ({owner: 'owner', assertCurrent: read.current,
  client: {from: (table: string) => ({select: table === 'money_entries' ? read.noteSelect : read.select})}})}));
beforeEach(() => {
  const query = {eq: read.noteEq, single: read.noteSingle};
  read.noteSelect.mockReturnValue(query);
  read.noteEq.mockReturnValue(query);
  read.noteSingle.mockResolvedValue({data: {description_text: null}, error: null});
});
afterEach(() => {setMoneyApiForTests(); vi.unstubAllGlobals();});

function fill(host: HTMLElement, name: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', {bubbles: true}));
}

function button(host: HTMLElement, label: string) {
  return [...host.querySelectorAll<HTMLButtonElement>('button')].find(control => control.textContent === label)!;
}

it.each([
  {case: 'merchant alone', splitNote: 'Apartment', edit: null, ledgerNote: 'January deposit'},
  {case: 'shown split note', splitNote: 'Apartment', edit: 'Apartment 4B', ledgerNote: 'January deposit'},
  {case: 'shown ledger note', splitNote: null, edit: 'February deposit', ledgerNote: 'February deposit'},
  {case: 'merchant alone from the replacement page', splitNote: 'Apartment', edit: null, ledgerNote: 'January deposit', page: true},
])('preserves the other notes and metadata when editing the $case of a live entry', async ({splitNote, edit, ledgerNote, page}) => {
  const snapshot = moneyScreenFixture(); snapshot.mode = 'live';
  const row = {...snapshot.entries.find(entry => entry.kind === 'expense')!, amountMinor: -12000, noteText: splitNote ?? 'January deposit',
    classificationId: moneyId(831), classificationVersion: 7, categoryId: snapshot.categories[0].id,
    splits: [{categoryId: snapshot.categories[0].id, amountMinor: 7000}, {categoryId: snapshot.categories[1].id, amountMinor: 5000}]};
  snapshot.entries = snapshot.entries.map(entry => entry.id === row.id ? row : entry);
  const complete = [{categoryId: row.categoryId, amountBaseMinor: 7000, ...(splitNote === null ? {} : {noteText: splitNote}), tags: ['first']},
    {categoryId: snapshot.categories[1].id, amountBaseMinor: 5000, noteText: 'Second note', tags: ['second']}];
  const query = {eq: read.eq, single: read.single};
  read.select.mockReturnValue(query); read.eq.mockReturnValue(query);
  read.single.mockResolvedValue({data: {id: row.classificationId, version: 7, splits: complete}, error: null});
  read.noteSingle.mockResolvedValue({data: {description_text: 'January deposit'}, error: null});
  const api = createDemoMoneyApi(), saved = vi.fn();
  const sent = vi.spyOn(api, 'command').mockImplementation(async command => ({operationId: command.operationId, status: 'applied', changed: [], actionNo: null, conflict: null}));
  setMoneyApiForTests(api);
  const url = window.location.href;
  if (page) window.history.replaceState(null, '', '/?flags=money,v8Look');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={page ? [`/money/spend/e/${row.id}/replace`] : ['/']}>
      <SnackbarProvider><MoneyPrivacyProvider blur={false}>
      {page ? <EntryDetail snapshot={snapshot} id={row.id} replace/> : <LogSpend snapshot={snapshot} replace={row} sheet onClose={() => {}} onSaved={saved}/>}
    </MoneyPrivacyProvider></SnackbarProvider></MemoryRouter></QueryClientProvider>));
    await act(async () => {
      fill(host, 'merchantText', 'Updated merchant');
      fill(host, 'reasonText', 'Correct merchant name');
      if (edit !== null) {
        const note = host.querySelector<HTMLTextAreaElement>('textarea[name="noteText"]')!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, edit);
        note.dispatchEvent(new Event('input', {bubbles: true}));
      }
    });
    await act(async () => button(host, page ? 'Replace entry' : 'Replace').click());
    expect(read.select).toHaveBeenCalledWith('id,version,splits');
    expect(read.eq).toHaveBeenCalledWith('user_id', 'owner');
    expect(read.eq).toHaveBeenCalledWith('id', row.classificationId);
    expect(read.noteSelect).toHaveBeenCalledWith('description_text');
    expect(read.noteEq).toHaveBeenCalledWith('user_id', 'owner');
    expect(read.noteEq).toHaveBeenCalledWith('id', row.id);
    expect(read.noteEq).toHaveBeenCalledWith('version', row.version);
    expect(read.current).toHaveBeenCalled();
    expect(sent).toHaveBeenCalledOnce();
    const splits = splitNote !== null && edit !== null ? [{...complete[0], noteText: edit}, complete[1]] : complete;
    expect(sent.mock.calls[0][0]).toMatchObject({resource: 'money_entries', operation: 'replace', patch: {
      merchantText: 'Updated merchant', noteText: ledgerNote, categoryId: null,
    }});
    expect(sent.mock.calls[0][0].patch.splits).toEqual(splits);
    if (!page) expect(saved).toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount()); client.clear(); host.remove();
    if (page) window.history.replaceState(null, '', url);
  }
});

it('uses the canonical Uncategorised ID when the empty category chip is selected and keeps the prior metadata', async () => {
  const snapshot = moneyScreenFixture(); snapshot.mode = 'live';
  const uncategorised = {id: moneyId(834), key: 'uncategorised.expense', label: 'Uncategorised spending', essential: false};
  snapshot.categories.push(uncategorised);
  const categoryId = snapshot.categories[0].id;
  const row = {...snapshot.entries.find(entry => entry.kind === 'expense')!, amountMinor: -12000,
    classificationId: moneyId(835), classificationVersion: 3, categoryId, splits: [{categoryId, amountMinor: 12000}]};
  const original = {categoryId, amountBaseMinor: 12000, noteText: 'Kept note', tags: ['keep']};
  const query = {eq: read.eq, single: read.single};
  read.select.mockReturnValue(query); read.eq.mockReturnValue(query);
  read.single.mockResolvedValue({data: {id: row.classificationId, version: 3, splits: [original]}, error: null});
  const api = createDemoMoneyApi();
  const sent = vi.spyOn(api, 'command').mockImplementation(async command => ({operationId: command.operationId, status: 'applied', changed: [], actionNo: null, conflict: null}));
  setMoneyApiForTests(api);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider><MoneyPrivacyProvider blur={false}>
      <LogSpend snapshot={snapshot} replace={row} sheet onClose={() => {}} onSaved={() => {}}/>
    </MoneyPrivacyProvider></SnackbarProvider></MemoryRouter></QueryClientProvider>));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="More choices for category"]')!.click());
    await act(async () => button(host, 'Uncategorised').click());
    await act(async () => fill(host, 'reasonText', 'Clear the category'));
    await act(async () => button(host, 'Replace').click());
    expect(sent).toHaveBeenCalledOnce();
    expect(sent.mock.calls[0][0].patch).toMatchObject({categoryId: null, splits: [{...original, categoryId: uncategorised.id}]});
  } finally {await act(async () => root.unmount()); client.clear(); host.remove();}
});

it('creates the first Uncategorised category through the current owner’s existing ledger command', async () => {
  const query = {eq: read.eq, maybeSingle: read.maybeSingle};
  read.select.mockReturnValue(query); read.eq.mockReturnValue(query);
  read.maybeSingle.mockResolvedValue({data: null, error: null});
  const api = createDemoMoneyApi();
  const sent = vi.spyOn(api, 'command').mockImplementation(async command => ({operationId: command.operationId, status: 'applied', changed: [], actionNo: null, conflict: null}));
  setMoneyApiForTests(api);
  const id = await uncategorisedCategoryId([], 'income');
  expect(read.eq).toHaveBeenCalledWith('user_id', 'owner');
  expect(read.eq).toHaveBeenCalledWith('key', 'uncategorised.income');
  expect(read.eq).toHaveBeenCalledWith('archived', false);
  expect(sent).toHaveBeenCalledOnce();
  expect(sent.mock.calls[0][0]).toMatchObject({resource: 'money_categories', operation: 'create', expectedVersion: 0,
    target: {id}, patch: {key: 'uncategorised.income', kind: 'income', label: 'Uncategorised'}});
});

it('preserves each retained live split’s complete classification and undoes at the classification receipt version', async () => {
  const snapshot = moneyScreenFixture(); snapshot.mode = 'live';
  const original = [
    {categoryId: snapshot.categories[0].id, amountBaseMinor: 4000, noteText: 'Breakfast', tags: ['morning']},
    {categoryId: snapshot.categories[1].id, amountBaseMinor: 2000, noteText: 'Drink', tags: ['visit']},
    {categoryId: snapshot.categories[2].id, amountBaseMinor: 6000, noteText: 'Ride', tags: ['trip']},
  ];
  const row = {...snapshot.entries.find(entry => entry.kind === 'expense')!, version: 3, amountMinor: -12000,
    classificationId: moneyId(836), classificationVersion: 9, categoryId: original[0].categoryId,
    splits: original.map(({categoryId, amountBaseMinor}) => ({categoryId, amountMinor: amountBaseMinor}))};
  const query = {eq: read.eq, single: read.single};
  read.select.mockReturnValue(query); read.eq.mockReturnValue(query);
  read.single.mockResolvedValue({data: {id: row.classificationId, version: 9, splits: original}, error: null});
  const api = createDemoMoneyApi(), close = vi.fn();
  const sent = vi.spyOn(api, 'command').mockImplementation(async command => ({operationId: command.operationId, status: 'applied',
    changed: [{resource: 'money_classifications', id: row.classificationId, version: command.expectedVersion + 1}], actionNo: null, conflict: null}));
  setMoneyApiForTests(api);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider><MoneySnackbarProvider>
      <MoneyPrivacyProvider blur={false}><SplitEditor snapshot={snapshot} row={row} sheet close={close}/></MoneyPrivacyProvider>
    </MoneySnackbarProvider></SnackbarProvider></MemoryRouter></QueryClientProvider>));
    await act(async () => button(host, 'Remove part 2').click());
    await act(async () => fill(host, 'amount-2', '80'));
    await act(async () => button(host, 'Save split').click());
    expect(read.eq).toHaveBeenCalledWith('user_id', 'owner');
    expect(read.eq).toHaveBeenCalledWith('id', row.classificationId);
    expect(read.current).toHaveBeenCalled();
    expect(sent).toHaveBeenCalledOnce();
    expect(sent.mock.calls[0][0]).toMatchObject({resource: 'money_classifications', operation: 'classify', expectedVersion: 9,
      target: {id: row.classificationId}, patch: {splits: [original[0], {...original[2], amountBaseMinor: 8000}]}});
    expect(close).toHaveBeenCalledOnce();
    await act(async () => button(host, 'Undo').click());
    expect(sent.mock.calls[1][0]).toMatchObject({resource: 'money_classifications', operation: 'classify', expectedVersion: 10,
      target: {id: row.classificationId}, patch: {splits: original}});
  } finally {await act(async () => root.unmount()); client.clear(); host.remove();}
});

it('changes the category from the live entry detail and can restore all original splits', async () => {
  const snapshot = moneyScreenFixture(); snapshot.mode = 'live';
  const [food, travel, other] = snapshot.categories;
  const original = [
    {categoryId: food.id, amountBaseMinor: 7000, noteText: 'First note', tags: ['morning']},
    {categoryId: travel.id, amountBaseMinor: 5000, noteText: 'Second note', tags: ['night']},
  ];
  const row = {...snapshot.entries.find(entry => entry.kind === 'expense')!, amountMinor: -12000, classificationId: moneyId(838),
    classificationVersion: 9, categoryId: food.id, splits: original.map(({categoryId, amountBaseMinor}) => ({categoryId, amountMinor: amountBaseMinor}))};
  snapshot.entries = [row];
  const query = {eq: read.eq, single: read.single};
  read.select.mockReturnValue(query); read.eq.mockReturnValue(query);
  read.single.mockResolvedValue({data: {id: row.classificationId, version: 9, splits: original}, error: null});
  const api = createDemoMoneyApi();
  const sent = vi.spyOn(api, 'command').mockImplementation(async command => ({operationId: command.operationId, status: 'applied',
    changed: [{resource: 'money_classifications', id: row.classificationId, version: command.expectedVersion + 1}], actionNo: 88, conflict: null}));
  setMoneyApiForTests(api);
  const url = window.location.href;
  window.history.replaceState(null, '', '/?flags=money,v8Look');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider><MoneySnackbarProvider>
      <MoneyPrivacyProvider blur={false}><EntryDetail snapshot={snapshot} id={row.id}/></MoneyPrivacyProvider>
    </MoneySnackbarProvider></SnackbarProvider></MemoryRouter></QueryClientProvider>));
    const category = [...host.querySelectorAll('button.v8-list-main')].find(control => control.querySelector('.v8-list-title')?.textContent === 'Category')!;
    await act(async () => category.click());
    const select = host.querySelector<HTMLSelectElement>('select[name="categoryId"]')!;
    await act(async () => { select.value = other.id; select.dispatchEvent(new Event('change', {bubbles: true})); });
    await act(async () => button(host, 'Save category').click());
    expect(sent.mock.calls[0][0]).toMatchObject({resource: 'money_classifications', operation: 'classify', target: {id: row.classificationId},
      expectedVersion: 9, patch: {splits: [{...original[0], categoryId: other.id}, original[1]]}});
    await act(async () => button(host, 'Undo').click());
    expect(sent.mock.calls[1][0]).toMatchObject({resource: 'money_classifications', operation: 'restore', target: {id: row.classificationId},
      expectedVersion: 10, patch: {actionNo: 88}});
  } finally {await act(async () => root.unmount()); client.clear(); host.remove(); window.history.replaceState(null, '', url);}
});

it.each(['account', 'classification'] as const)('does not apply the Split write after the %s changes during the read', async change => {
  const snapshot = moneyScreenFixture(); snapshot.mode = 'live';
  const categoryId = snapshot.categories[0].id;
  const splits = [{categoryId, amountMinor: 7000}, {categoryId: snapshot.categories[1].id, amountMinor: 5000}];
  const row = {...snapshot.entries.find(entry => entry.kind === 'expense')!, amountMinor: -12000,
    classificationId: moneyId(837), classificationVersion: 6, categoryId, splits};
  const query = {eq: read.eq, single: read.single};
  read.select.mockReturnValue(query); read.eq.mockReturnValue(query);
  let returnRead!: (value: unknown) => void;
  read.single.mockReturnValue(new Promise(resolve => {returnRead = resolve;}));
  const api = createDemoMoneyApi();
  const sent = vi.spyOn(api, 'command');
  setMoneyApiForTests(api);
  publishAuth({id: 'first-test-owner'});
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider><MoneyPrivacyProvider blur={false}>
      <SplitEditor snapshot={snapshot} row={row} sheet close={() => {}}/>
    </MoneyPrivacyProvider></SnackbarProvider></MemoryRouter></QueryClientProvider>));
    await act(async () => button(host, 'Save split').click());
    await act(async () => {
      if (change === 'account') publishAuth({id: 'second-test-owner'});
      returnRead({data: {id: row.classificationId, version: change === 'account' ? 6 : 7, splits}, error: null});
    });
    expect(sent).not.toHaveBeenCalled();
    if (change === 'classification') expect(host.textContent).toContain('The entry changed. Refresh before editing it.');
  } finally {await act(async () => root.unmount()); client.clear(); host.remove(); publishAuth(null);}
});
