import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, useLocation, useNavigate} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import type {MoneyTodayCard} from '../../../src/data/money/contract';
import type {HomeSummary, TodayNeedsYou as Candidates} from '../../../src/data/types';
import type {BlockSheetProps} from '../../../src/features/calendar/block-sheet/BlockSheet';
import TodayNeedsYou from '../../../src/features/home/v7/TodayNeedsYou';
import {buildTodayNeedsYou} from '../../../src/features/home/v7/todayNeedsYouModel';
import {cachePendingPosition} from '../../../src/features/reader/shared/positionCache';
import {indexSections, resolveReadingVisit} from '../../../src/features/reader/shared/readingModel';
import {SnackbarProvider} from '../../../src/ui/v8';

const fake = vi.hoisted(() => ({
  rpc: vi.fn(), command: vi.fn(), browserOpen: vi.fn(), browserSessions: vi.fn(),
  refresh: vi.fn(), locked: false, revealed: false, native: false,
}));

vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({rpc: fake.rpc})}));
vi.mock('../../../src/data/money', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data/money')>(), getMoneyApi: () => ({command: fake.command}),
}));
vi.mock('../../../src/flags', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/flags')>(), isFlagOn: (flag: string) => flag === 'reader' || flag === 'money',
}));
vi.mock('../../../src/features/money/appLock', () => ({useMoneyLocked: () => fake.locked}));
vi.mock('../../../src/features/money/amountReveal', () => ({useAmountsRevealed: () => fake.revealed}));
vi.mock('../../../src/platform/port', () => ({platformPort: {life: {
  supports: () => fake.native, browserOpen: fake.browserOpen, browserSessions: fake.browserSessions,
}}}));
vi.mock('../../../src/features/calendar/block-sheet/BlockSheet', () => ({default: testEditor}));

const day = '2026-12-08', now = Date.parse('2026-12-08T16:00:00Z');
const expiresAt = '2026-12-08T17:00:00Z';
const approval = {id: 'approval-command', requestId: 'phone-approval', sessionId: 'drive-session', host: 'notes.example', request: 'Read only · Open the course notes', expiresAt};
const drive = {id: 'drive-session', task: 'Check the reading list', expiresAt};
const bill = {id: 'bill-elec', label: 'Electricity ₹1,234', dueOn: '2026-12-11', amountMinor: 123400, version: 4};
const mail = {id: 'mail-abstract', title: 'Send the seminar abstract', detail: 'Department notice', at: '2026-12-09T01:00:00Z', scheduleDate: null};
const research = {id: 'research-one', question: 'Study topology reading lists', reportId: 'report-one'};
const reading = {id: 'book-one', title: 'Topology notes', sectionId: 'section-one', layer: 'explained' as const};
const fact = {unit: 'INR_minor', grade: 'confirmed', value: 500000, asOf: expiresAt, basis: []} as const;

function snapshot(fields: Partial<Candidates> = {}, due = 9, privacy: Partial<MoneyTodayCard> = {}): HomeSummary {
  return {resume: null, pendingProposals: 0, projects: [], due,
    life: {rows: [], needsYou: {approvals: [approval], drive: [drive], bills: [bill], mailDeadlines: [mail], research: [research], reading, ...fields}},
    money: {availableNow: {...fact, basis: []}, safeToSpend: null, urgent: null, hidden: false, blurAmounts: false, asOf: expiresAt, ...privacy},
  };
}

function testEditor({date, draft}: BlockSheetProps) {
  return <output data-editor-date={date} data-start={draft?.startsAt} data-end={draft?.endsAt} data-zone={draft?.zone}>{draft?.title}</output>;
}

function Harness({home, hideLife}: {home: HomeSummary; hideLife: boolean}) {
  const navigate = useNavigate(), location = useLocation();
  return <SnackbarProvider>
    {location.pathname === '/' && <TodayNeedsYou home={home} day={day} now={now} zone="America/Los_Angeles" hideLife={hideLife}
      onRefresh={fake.refresh} onStartReview={() => navigate('/review?start=1')}/>}
    <output data-location>{location.pathname + location.search}</output>
  </SnackbarProvider>;
}

let host: HTMLDivElement, client: QueryClient, root: ReturnType<typeof createRoot>;
const preview = () => host.querySelector('section[aria-labelledby]');
const locationText = () => host.querySelector('[data-location]')?.textContent;
const states = (within: ParentNode | null) => [...(within?.querySelectorAll('[data-needs-kind]') ?? [])]
  .map(row => row.getAttribute('data-needs-kind'));
const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>('button')]
  .find(control => (control.getAttribute('aria-label') || control.textContent?.trim()) === label);

async function mount(home = snapshot(), hideLife = false) {
  await act(async () => {root.render(<QueryClientProvider client={client}><MemoryRouter><Harness home={home} hideLife={hideLife}/></MemoryRouter></QueryClientProvider>);});
}

async function click(label: string, within: ParentNode = document) {
  const control = button(label, within);
  expect(control, label).toBeDefined();
  await act(async () => control!.click());
}

async function menu(title: string, action: string, within: ParentNode = document) {
  await click(`Actions for ${title}`, within);
  const submenu = document.querySelector('[role="menu"]');
  expect(submenu).not.toBeNull();
  await click(action, submenu!);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
  localStorage.clear();
  publishAuth({id: 'test-owner'});
  fake.rpc.mockReset().mockResolvedValue({data: true, error: null});
  fake.command.mockReset().mockResolvedValue({status: 'applied', actionNo: 45});
  fake.browserOpen.mockReset().mockResolvedValue({ok: true});
  fake.browserSessions.mockReset().mockResolvedValue({ok: true, sessions: [{id: drive.id, state: 'active'}]});
  fake.refresh.mockReset();
  fake.locked = fake.native = fake.revealed = false;
  client = new QueryClient();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  vi.unstubAllGlobals();
});

describe('Today Needs you', () => {
  it('renders five rows in urgency order with status, inline action and ellipsis, then gives access to all seven', async () => {
    await mount();
    expect(states(preview())).toEqual(['approval', 'drive', 'bill', 'mail', 'review']);
    expect(preview()?.textContent).toContain(approval.host);
    expect(preview()?.textContent).toContain(approval.request);
    for (const row of preview()!.querySelectorAll('[data-needs-kind]')) {
      expect(row.querySelector('.v8-today-needs-status svg[aria-hidden="true"]')).not.toBeNull();
      expect(row.querySelector('.v8-today-needs-status')?.textContent).toBeTruthy();
      expect(row.querySelectorAll('button')).toHaveLength(2);
    }
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.command).not.toHaveBeenCalled();
    expect(fake.browserSessions).not.toHaveBeenCalled();
    await click('See all (7)');
    expect(states(host.querySelector('dialog[open]'))).toEqual(['approval', 'drive', 'bill', 'mail', 'review', 'research', 'reading']);
  });

  it('filters expired requests, the inclusive Money window, and research without a committed report', () => {
    const home = snapshot({approvals: [{...approval, expiresAt: new Date(now).toISOString()}], billDay: '2026-12-09',
      bills: [{...bill, id: 'past', dueOn: day}, {...bill, dueOn: '2026-12-12'}, {...bill, id: 'later', dueOn: '2026-12-13'}],
      research: [{...research, reportId: ''}]});
    const rows = buildTodayNeedsYou(home, {day, zone: 'America/Los_Angeles', now, hideLife: false, moneyEnabled: true,
      moneyLocked: false, amountsRevealed: false, readerEnabled: true});
    expect(rows.map(row => row.key)).toEqual(['drive:drive-session', 'bill:bill-elec', 'mail:mail-abstract', 'review', 'reading:book-one']);
    expect(rows[1].detail).toContain('Due in 3 days');
  });

  it('hides Life-owned rows while preserving Money and study, and omits the entire list when there are no items', async () => {
    await mount(snapshot(), true);
    expect(states(preview())).toEqual(['bill', 'review', 'reading']);
    expect(button('See all (7)')).toBeUndefined();
    await mount(snapshot({reading: null}, 0, {hidden: true}), true);
    expect(preview()).toBeNull();
  });

  it('masks amounts and label text under Money privacy and strips both while Money is locked', async () => {
    const hidden = snapshot({approvals: [], drive: []}, 0, {blurAmounts: true});
    await mount(hidden);
    expect(preview()?.innerHTML).not.toContain('1,234');
    expect(preview()?.textContent).toContain('₹ •••••');
    fake.revealed = true;
    await mount(hidden);
    expect(preview()?.textContent).toContain('₹1,234');
    fake.locked = true;
    await mount(hidden);
    expect(preview()?.textContent).toContain('Upcoming bill');
    expect(preview()?.innerHTML).not.toMatch(/Electricity|1,234|₹/);
  });

  it('wakes the selected approval command and keeps the phone handoff even when the session is listed', async () => {
    fake.native = true;
    const other = {...approval, id: 'other-command', requestId: 'other-approval', sessionId: 'other-session', host: 'other.example'};
    await mount(snapshot({approvals: [other, approval]}));
    const [, selected] = preview()!.querySelectorAll('[data-needs-kind="approval"]');
    expect(selected).toBeDefined();
    await click('Open', selected);
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('today_needs_you_open_approval',
      {p_approval_id: approval.id, p_expected_owner: 'test-owner'});
    expect(fake.browserOpen).not.toHaveBeenCalled();
    const handoff = host.querySelector('dialog[open]');
    expect(handoff?.querySelector('strong')?.textContent).toBe(approval.host);
    expect(handoff?.textContent).toContain('Open Lemma Browser on the phone running this session to approve or deny the pending request.');
    expect(button('Approve')).toBeUndefined();
  });

  it('starts Deny immediately and offers success and Undo only after its matching write confirms', async () => {
    let finish!: (result: {data: true; error: null}) => void;
    fake.rpc.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    await mount();
    await menu(approval.host, 'Deny');
    expect(states(preview())).not.toContain('approval');
    expect(host.textContent).not.toContain('Approval denied.');
    expect(button('Undo')).toBeUndefined();
    const [, args] = fake.rpc.mock.calls[0];
    expect(args).toMatchObject({p_approval_id: approval.id, p_undo: false, p_expected_owner: 'test-owner'});
    expect(fake.rpc).toHaveBeenCalledTimes(1);
    await act(async () => finish({data: true, error: null}));
    expect(host.textContent).toContain('Approval denied.');
    await click('Undo');
    expect(fake.rpc).toHaveBeenLastCalledWith('today_needs_you_approval', {...args, p_undo: true});
    expect(states(preview())[0]).toBe('approval');
  });

  it('routes an already-claimed approval to phone Deny without pretending to cancel its native prompt', async () => {
    await mount(snapshot({approvals: [{...approval, onPhone: true}]}));
    await menu(approval.host, 'Deny on phone');
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('today_needs_you_open_approval',
      {p_approval_id: approval.id, p_expected_owner: 'test-owner'});
    expect(states(preview())).toContain('approval');
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Deny the pending request in Lemma Browser on the phone running this session.');
    expect(host.textContent).not.toContain('Approval denied.');
    expect(button('Undo')).toBeUndefined();
  });

  it('keeps a raced phone claim visible and offers phone Deny after the server refuses the web action', async () => {
    fake.rpc.mockResolvedValueOnce({data: false, error: null});
    const other = {...approval, id: 'other-command', requestId: 'other-approval', host: 'other.example'};
    await mount(snapshot({approvals: [other, approval]}));
    await menu(approval.host, 'Deny');
    expect(preview()?.textContent).toContain(approval.host);
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('today_needs_you_approval',
      {p_approval_id: approval.id, p_operation_id: expect.any(String), p_undo: false, p_expected_owner: 'test-owner'});
    expect(fake.refresh).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain('Approval denied.');
    expect(button('Undo')).toBeUndefined();
    await click('Open', host.querySelector('.v8-snackbar')!);
    expect(fake.rpc).toHaveBeenNthCalledWith(2, 'today_needs_you_open_approval',
      {p_approval_id: approval.id, p_expected_owner: 'test-owner'});
    const handoff = host.querySelector('dialog[open]');
    expect(handoff?.querySelector('strong')?.textContent).toBe(approval.host);
    expect(handoff?.textContent).toContain('Deny the pending request in Lemma Browser on the phone running this session.');
  });

  it('keeps the overflow menu inside the desktop See all dialog and makes Undo reachable when it closes', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(min-width:700px)', addEventListener() {}, removeEventListener() {}}));
    await mount();
    await click('See all (7)');
    const sheet = host.querySelector('dialog[open]')!;
    await click(`Actions for ${approval.host}`, sheet);
    expect(sheet.querySelector('[role="menu"]')).not.toBeNull();
    await click('Deny', sheet);
    expect(host.querySelector('dialog[open]')).toBeNull();
    await click('Undo');
    expect(states(preview())[0]).toBe('approval');
  });

  it('wakes the selected Drive session for Watch and sends the same session ID to Stop', async () => {
    fake.native = true;
    const other = {...drive, id: 'other-drive', task: 'Read the other list'};
    await mount(snapshot({drive: [other, drive]}));
    const [, selected] = preview()!.querySelectorAll('[data-needs-kind="drive"]');
    expect(selected).toBeDefined();
    await click('Watch', selected);
    expect(fake.browserOpen).not.toHaveBeenCalled();
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('today_needs_you_watch_drive', {p_session_id: drive.id, p_expected_owner: 'test-owner'});
    expect(host.querySelector('dialog[open] strong')?.textContent).toBe(drive.task);
    await click('Done');
    await menu(drive.task, 'Stop');
    expect(fake.rpc).toHaveBeenCalledTimes(2);
    expect(fake.rpc).toHaveBeenNthCalledWith(2, 'today_needs_you_stop_drive', {p_session_id: drive.id, p_expected_owner: 'test-owner'});
    expect(preview()?.textContent).not.toContain(drive.task);
    expect(host.textContent).toContain('Life stopped on your devices.');
    expect(button('Undo')).toBeUndefined();
  });

  it.each(['Watch', 'Open'])('keeps %s on the phone handoff when the installed bridge cannot locate the selected session', async action => {
    fake.native = true;
    fake.browserSessions.mockResolvedValueOnce({ok: false, error: 'unsupported'});
    await mount();
    await click(action, preview()!);
    expect(fake.browserOpen).not.toHaveBeenCalled();
    const sheet = host.querySelector('dialog[open]');
    expect(sheet?.textContent).toContain(action === 'Open'
      ? 'Open Lemma Browser on the phone running this session' : 'Open Lemma Browser on the phone running this Drive task');
    await click('Open Browser on this phone', sheet!);
    expect(fake.browserOpen).toHaveBeenCalledExactlyOnceWith({});
    expect(host.querySelector('dialog[open]')).not.toBeNull();
    if (action === 'Open') expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('today_needs_you_open_approval',
      {p_approval_id: approval.id, p_expected_owner: 'test-owner'});
    else expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('today_needs_you_watch_drive',
      {p_session_id: drive.id, p_expected_owner: 'test-owner'});
  });

  it('hands off Watch to the connected phone when this device has a different session', async () => {
    fake.native = true;
    fake.browserSessions.mockResolvedValueOnce({ok: true, sessions: [{id: 'different-session', state: 'active'}]});
    await mount();
    await click('Watch', preview()!);
    expect(fake.browserOpen).not.toHaveBeenCalled();
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Open Lemma Browser on the phone running this Drive task');
  });

  it('refreshes Today when the selected Drive session has ended before Watch', async () => {
    fake.rpc.mockResolvedValueOnce({data: false, error: null});
    await mount();
    await click('Watch', preview()!);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(host.textContent).toContain('Could not open that Drive task. Refresh Today and try again.');
    expect(fake.browserOpen).not.toHaveBeenCalled();
    expect(fake.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('keeps the latest phone handoff when an earlier wake finishes with %s', async accepted => {
    let finishFirst!: (result: {data: boolean; error: null}) => void;
    fake.rpc.mockImplementationOnce(() => new Promise(resolve => {finishFirst = resolve;}));
    await mount();
    await click('Open', preview()!.querySelector('[data-needs-kind="approval"]')!);
    await click('Watch', preview()!.querySelector('[data-needs-kind="drive"]')!);
    expect(host.querySelector('dialog[open] strong')?.textContent).toBe(drive.task);
    await act(async () => finishFirst({data: accepted, error: null}));
    expect(host.querySelector('dialog[open] strong')?.textContent).toBe(drive.task);
    expect(host.textContent).not.toContain('Could not open that approval');
    expect(fake.refresh).not.toHaveBeenCalled();
  });

  it('marks paid through the versioned Money command and undoes against its receipt', async () => {
    await mount();
    await click('See all (7)');
    await click('Mark paid', host.querySelector('dialog[open]')!);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(fake.command).toHaveBeenCalledWith(expect.objectContaining({resource: 'money_obligations', operation: 'mark_paid',
      target: {id: bill.id}, expectedVersion: bill.version, patch: {}}));
    expect(states(preview())).not.toContain('bill');
    await click('Undo');
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('today_needs_you_undo_bill', {p_bill_id: bill.id, p_action_no: 45, p_expected_owner: 'test-owner'});
    expect(states(preview())).toContain('bill');
  });

  it('restores a rejected removal and reports a rejected Undo without inventing a restored item', async () => {
    fake.rpc.mockResolvedValueOnce({data: false, error: null});
    await mount();
    await menu(approval.host, 'Deny');
    expect(states(preview())).toContain('approval');
    expect(host.textContent).toContain('Could not deny this approval. Open it on your phone to deny it there.');
    await menu(approval.host, 'Deny');
    fake.rpc.mockResolvedValueOnce({data: false, error: null});
    await click('Undo');
    expect(states(preview())).not.toContain('approval');
    expect(host.textContent).toContain('Could not undo the change.');
  });

  it.each([
    {scheduleDate: null, date: '2026-12-08', start: '2026-12-09T01:00:00Z', end: '2026-12-09T01:15:00.000Z'},
    {scheduleDate: '2026-12-09', date: '2026-12-09', start: '2026-12-09T17:00:00.000Z', end: '2026-12-09T17:15:00.000Z'},
  ])('opens the Calendar editor with the prefilled date $date, title, and time', async ({scheduleDate, date, start, end}) => {
    await mount(snapshot({mailDeadlines: [{...mail, scheduleDate}]}));
    await click('Add to calendar', preview()!);
    expect(locationText()).toBe('/');
    await vi.waitFor(async () => {await act(async () => {}); expect(host.querySelector('[data-editor-date]')).not.toBeNull();});
    const editor = host.querySelector('[data-editor-date]');
    expect(editor?.getAttribute('data-editor-date')).toBe(date);
    expect(editor?.getAttribute('data-start')).toBe(start);
    expect(editor?.getAttribute('data-end')).toBe(end);
    expect(editor?.getAttribute('data-zone')).toBe('America/Los_Angeles');
    expect(editor?.textContent).toBe(mail.title);
  });

  it('keeps the owner’s open Calendar draft when the refreshed Needs you list becomes empty', async () => {
    await mount(snapshot());
    await click('Add to calendar', preview()!);
    await vi.waitFor(async () => {await act(async () => {}); expect(host.querySelector('[data-editor-date]')).not.toBeNull();});
    await mount(snapshot({approvals: [], drive: [], bills: [], mailDeadlines: [], research: [], reading: null}, 0));
    expect(preview()).toBeNull();
    expect(host.querySelector('[data-editor-date]')?.textContent).toBe(mail.title);
  });

  it('starts the normal Review round', async () => {
    await mount();
    await click('Start', preview()!);
    expect(locationText()).toBe('/review?start=1');
  });

  it.each([
    {action: 'Open report', url: '/read/report-one'},
    {action: 'Continue reading', url: '/read/book-one/section-one?layer=explained'},
  ])('routes $action to the Reader entry from the summary', async ({action, url}) => {
    await mount();
    await click('See all (7)');
    await click(action, host.querySelector('dialog[open]')!);
    expect(locationText()).toBe(url);
  });

  it('uses the owner’s already-open book and its on-device position when Home has no saved book', async () => {
    cachePendingPosition('test-owner', reading.id, {sectionId: 'newer-section', layer: 'crash', updatedAt: now,
      anchor: {block: null, offset: 0, fraction: .3}});
    client.setQueryData(['reader-book', 'test-owner', reading.id], {id: reading.id, title: reading.title, ownerId: 'test-owner',
      position: null, progress: [], sections: [{id: 'newer-section', parentId: null, ord: 1, kind: 'chapter', title: 'Spaces', minutes: {}}]});
    await mount(snapshot({approvals: [], drive: [], reading: null}));
    await click('Continue reading', preview()!);
    expect(locationText()).toBe('/read/book-one');
  });

  it('opens the progress-only section and layer through the real Reader resolver', async () => {
    const sections = ['chapter-one', 'chapter-two'].map((id, ord) => ({id, ord, parentId: null,
      kind: 'chapter', title: id, minutes: {}}));
    await mount(snapshot({approvals: [], drive: [], reading: {...reading, sectionId: 'chapter-two'}}));
    await click('Continue reading', preview()!);
    const route = new URL(locationText()!, 'https://lemma.test');
    const visit = resolveReadingVisit(indexSections(sections), null, route.pathname.split('/')[3], route.searchParams);
    expect(visit.section?.id).toBe('chapter-two');
    expect(visit.layer).toBe('explained');
  });
});
