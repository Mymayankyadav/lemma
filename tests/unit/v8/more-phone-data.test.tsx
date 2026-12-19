import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter, Route, Routes} from 'react-router';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import More from '../../../src/features/browser-hub/More';
import {CompanionPhoneData} from '../../../src/app/v12/CompanionPhoneData';
import {openPhoneData, phoneDataEntryAvailable} from '../../../src/platform/phoneData';
import {toast} from '../../../src/ui/Toast';

// OS-L61: More › Phone data opens the Canary's phone data screen (A29).
vi.mock('../../../src/features/browser-hub/navigationAttention', () => ({
  useNavigationAttention: () => ({life: 0, security: 0, failed: false}),
  attentionText: (count: number) => String(count),
}));
vi.mock('../../../src/platform/browser', () => ({browserLastTabAvailable: () => true, openBrowser: vi.fn()}));
vi.mock('../../../src/platform/phoneData', () => ({phoneDataEntryAvailable: vi.fn(), openPhoneData: vi.fn()}));
vi.mock('../../../src/ui/Toast', () => ({toast: vi.fn()}));

let host: HTMLDivElement, root: Root;

async function render(available: boolean) {
  vi.mocked(phoneDataEntryAvailable).mockResolvedValue(available);
  await act(async () => root.render(<MemoryRouter initialEntries={['/more']}>
    <Routes><Route path="/more" element={<More/>}/></Routes>
  </MemoryRouter>));
}

const rows = () => [...host.querySelectorAll<HTMLElement>('.workspace-more-list > .workspace-more-link')].map(row => row.getAttribute('aria-label'));
const phoneData = () => host.querySelector<HTMLButtonElement>('button[data-more-phone-data]');

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,osNav');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  history.replaceState(null, '', '/');
  vi.resetAllMocks();
});

test('More has no Phone data row where the app cannot open the phone data screen', async () => {
  await render(false);
  expect(phoneDataEntryAvailable).toHaveBeenCalledOnce();
  expect(phoneData()).toBeNull();
  expect(rows()).toEqual(['Life', 'Progress', 'Calendar', 'Reader', 'Tasks', 'Notebook', 'Security', 'Settings']);
});

test('the Canary lists Phone data directly under Life as a labelled button', async () => {
  await render(true);
  expect(rows()).toEqual(['Life', 'Phone data', 'Progress', 'Calendar', 'Reader', 'Tasks', 'Notebook', 'Security', 'Settings']);
  const row = phoneData()!;
  expect(row.type).toBe('button');
  expect(row.textContent).toContain('Health Connect, screen time and mail on this phone');
});

test('a tap opens the phone data screen once and stays on More', async () => {
  let respond!: (result: 'opened' | 'failed') => void;
  vi.mocked(openPhoneData).mockImplementation(() => new Promise(resolve => {respond = resolve;}));
  await render(true);
  await act(async () => {phoneData()!.click(); phoneData()!.click();});
  expect(openPhoneData).toHaveBeenCalledOnce();
  await act(async () => respond('opened'));
  expect(toast).not.toHaveBeenCalled();
  expect(phoneData()).not.toBeNull();
  vi.mocked(openPhoneData).mockResolvedValueOnce('opened');
  await act(async () => phoneData()!.click());
  expect(openPhoneData).toHaveBeenCalledTimes(2);
});

test('a screen that cannot open says so', async () => {
  vi.mocked(openPhoneData).mockResolvedValueOnce('failed');
  await render(true);
  await act(async () => phoneData()!.click());
  expect(toast).toHaveBeenCalledExactlyOnceWith('Could not open Phone data. Try again.', {tone: 'danger'});
});

test('V12 rehomes the native Phone data action in Life Companion without duplicating More', async () => {
  history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,v12Look,osNav');
  await render(true);
  expect(phoneData()).toBeNull();
  vi.mocked(openPhoneData).mockResolvedValueOnce('failed');
  await act(async () => root.render(<MemoryRouter initialEntries={['/life?section=companion']} key="companion">
    <CompanionPhoneData/>
  </MemoryRouter>));
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="Phone data"]')!;
  expect(button).not.toBeNull();
  await act(async () => button.click());
  expect(openPhoneData).toHaveBeenCalledOnce();
  expect(toast).toHaveBeenCalledExactlyOnceWith('Could not open Phone data. Try again.', {tone: 'danger'});
});

test('Companion has no Phone data action on unsupported devices', async () => {
  vi.mocked(phoneDataEntryAvailable).mockResolvedValue(false);
  await act(async () => root.render(<MemoryRouter initialEntries={['/life?section=companion']}><CompanionPhoneData/></MemoryRouter>));
  expect(host.querySelector('button[aria-label="Phone data"]')).toBeNull();
});
