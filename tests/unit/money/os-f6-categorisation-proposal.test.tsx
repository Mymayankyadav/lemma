import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setMoneyApiForTests } from '../../../src/data/money';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { moneyId } from '../../../src/data/money/persona';
import { CategorisationProposalEditor } from '../../../src/features/money/CategorisationProposalEditor';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { editedProposalCommands, readCategorisationProposal } from '../../../src/features/money/proposalEditor';
import { moneyScreenFixture } from '../../fixtures/os-f6-money';

const getOwner = vi.hoisted(() => vi.fn());
vi.mock('../../../src/data/money/session', async original => ({
  ...await original<typeof import('../../../src/data/money/session')>(), getMoneyOwnerSession: getOwner,
}));

beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true));
afterEach(() => { setMoneyApiForTests(); vi.unstubAllGlobals(); });

function fixture() {
  const snapshot = { ...moneyScreenFixture(), mode: 'live' as const };
  const [food, drink, transport] = snapshot.categories;
  Object.assign(drink, { key: 'food.chai' });
  const [first, second] = snapshot.entries.filter(entry => entry.kind === 'expense');
  first.classificationId = moneyId(8141); first.classificationVersion = 4;
  second.classificationId = moneyId(8142); second.classificationVersion = 7;
  const proposal = { ...snapshot.proposals[0], kind: 'categorise', version: 3,
    expiresAt: new Date(Date.now() + 60_000).toISOString(), patch: { items: [{ entryNo: 21, splits: [
      { categoryId: drink.id, amountMinor: 6_000, noteText: 'Suggested note', tags: ['suggested'] },
      { categoryId: food.id, amountMinor: 4_000 },
    ] }, { entryNo: 22, categoryKey: 'food.chai' }] } };
  Object.assign(proposal, { citations: [{ label: 'Owner evidence' }] });
  snapshot.proposals = [proposal];
  const entries = [
    { id: first.id, entry_no: 21, version: first.version, kind: 'purchase', status: 'posted', merchant_text: 'Market' },
    { id: second.id, entry_no: 22, version: second.version, kind: 'purchase', status: 'posted', merchant_text: 'Bakery' },
  ];
  const classifications = [
    { id: first.classificationId, entry_id: first.id, version: first.classificationVersion, splits: [
      { categoryId: food.id, amountBaseMinor: 7_000, noteText: 'Recorded note', tags: ['recorded'] },
      { categoryId: drink.id, amountBaseMinor: 3_000, noteText: 'Second part', tags: ['weekday'] },
    ] },
    { id: second.classificationId, entry_id: second.id, version: second.classificationVersion, splits: [{ categoryId: food.id, amountBaseMinor: 2_500 }] },
  ];
  const readSnapshot = vi.fn(async () => snapshot);
  const auth = { owner: moneyId(7890), assertCurrent: vi.fn(), client: { from: vi.fn((table: string) => ({
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn(async () => ({
      data: table === 'money_entries' ? entries : classifications, error: null,
    })),
  })) } };
  getOwner.mockResolvedValue(auth);
  setMoneyApiForTests({ ...createDemoMoneyApi(), mode: 'live', snapshot: readSnapshot });
  return { snapshot, proposal, classifications, auth, readSnapshot, food, drink, transport };
}

it('edits selected entry categories and split amounts through a versioned replacement and preserves complete split details', async () => {
  const { snapshot, proposal, auth, food, drink, transport } = fixture();
  const host = document.createElement('div');
  document.body.append(host);
  const client = new QueryClient(), root = createRoot(host), save = vi.fn();
  const button = (label: string) => [...host.querySelectorAll('button')].find(row => row.textContent === label)!;
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><MoneyPrivacyProvider blur={false}>
      <CategorisationProposalEditor proposal={proposal} snapshot={snapshot} busy={false} stale={false} close={() => {}} save={save}/>
    </MoneyPrivacyProvider></MemoryRouter></QueryClientProvider>));
    await act(async () => { await vi.waitFor(() => expect(host.querySelectorAll('select')).toHaveLength(3)); });
    expect(auth.client.from.mock.calls.map(([table]) => table)).toEqual(['money_entries', 'money_classifications']);
    expect(host.querySelector<HTMLSelectElement>('select')?.value).toBe(drink.id);
    expect(host.textContent).toContain('Recorded note · Suggested note');
    expect(host.textContent).toContain('Second part');

    await act(async () => button('Add split').click());
    const [firstCategory, , newCategory] = host.querySelectorAll('select');
    const [firstAmount, , newAmount] = host.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]');
    await act(async () => {
      firstCategory.value = transport.id;
      firstCategory.dispatchEvent(new Event('change', { bubbles: true }));
      newCategory.value = food.id;
      newCategory.dispatchEvent(new Event('change', { bubbles: true }));
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setValue.call(firstAmount, '50');
      firstAmount.dispatchEvent(new Event('input', { bubbles: true }));
      setValue.call(newAmount, '10');
      newAmount.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Save').click());
    expect(save).toHaveBeenCalledTimes(1);
    const [payload, sourceHash] = save.mock.calls[0];
    expect(sourceHash).toBe(proposal.snapshotHash);
    expect(payload.items).toEqual([
      { entryNo: 21, splits: [
        { categoryId: transport.id, amountBaseMinor: 5_000, noteText: 'Recorded note · Suggested note', tags: ['recorded', 'suggested'] },
        { categoryId: food.id, amountBaseMinor: 4_000, noteText: 'Second part', tags: ['weekday'] },
        { categoryId: food.id, amountBaseMinor: 1_000, tags: [] },
      ] }, { entryNo: 22, splits: [{ categoryId: drink.id, amountBaseMinor: 2_500, tags: [] }] },
    ]);
    const [resolve, create, approve] = editedProposalCommands(proposal, payload)!;
    expect(resolve).toMatchObject({ operation: 'reject', target: { id: proposal.id }, expectedVersion: 3 });
    expect(create).toMatchObject({ operation: 'create', patch: { kind: 'categorise', payload, citations: [{ label: 'Owner evidence' }] } });
    expect(approve).toMatchObject({ operation: 'approve', target: { id: create.target.id }, expectedVersion: 1, patch: {} });
  } finally { await act(async () => root.unmount()); client.clear(); host.remove(); }
});

it('rejects an edit when the full classification version or the original proposal watermark changed', async () => {
  const { proposal, snapshot, classifications, readSnapshot } = fixture();
  classifications[0].version++;
  await expect(readCategorisationProposal(proposal, snapshot)).rejects.toThrow(/entry changed/i);
  classifications[0].version--;
  readSnapshot.mockResolvedValue({ ...snapshot, watermark: 'changed later' });
  await expect(readCategorisationProposal(proposal, snapshot)).rejects.toThrow(/figures changed/i);
});
