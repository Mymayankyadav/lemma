import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, useSyncExternalStore} from 'react';
import {createRoot} from 'react-dom/client';
import {createHashRouter, RouterProvider, useLocation} from 'react-router';
import {afterEach, expect, it, vi} from 'vitest';
import {authOwner, onAccountChange, publishAuth} from '../../../src/data/authBoundary';
import type {HomeSummary} from '../../../src/data/types';
import type {BlockSheetProps} from '../../../src/features/calendar/block-sheet/BlockSheet';
import BlockSheetActions from '../../../src/features/calendar/block-sheet/BlockSheetActions';
import TodayNeedsYou from '../../../src/features/home/v7/TodayNeedsYou';
import {SnackbarProvider} from '../../../src/ui/v8';

vi.mock('../../../src/features/calendar/block-sheet/BlockSheet', () => ({default: DraftEditor}));

const privateTitle = 'Owner A private mail topic', privateTime = '2026-12-08T17:00:00Z';
const home: HomeSummary = {resume: null, pendingProposals: 0, projects: [], due: 0,
  life: {rows: [], needsYou: {approvals: [], drive: [], bills: [], research: [], reading: null,
    mailDeadlines: [{id: 'private-mail', title: privateTitle, detail: '', at: privateTime, scheduleDate: null}]}}};

function DraftEditor({draft}: BlockSheetProps) {
  return <output data-draft data-start={draft?.startsAt} data-end={draft?.endsAt} data-zone={draft?.zone}>{draft?.title}</output>;
}
function Home() {
  const owner = useSyncExternalStore(onAccountChange, authOwner, authOwner);
  return <TodayNeedsYou home={owner === 'owner-a' ? home : {...home, life: null}} hideLife={false}
    day="2026-12-08" zone="UTC" now={Date.parse('2026-12-08T15:00:00Z')} onRefresh={() => {}} onStartReview={() => {}}/>;
}
function Calendar() {
  const {search} = useLocation();
  return <BlockSheetActions blocks={[]} date={new URLSearchParams(search).get('date')!} zone="UTC"
    ready onRefresh={() => {}} showLaunchers={false} editor={DraftEditor}/>;
}
const wait = async (check: () => void) => vi.waitFor(async () => {await act(async () => {}); check();});

afterEach(() => {
  publishAuth(null);
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

it.each(['in place', 'through browser history'])('keeps a mail draft private when accounts change %s', async transition => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', '/lemma/?demo=0&flags=v7Shell,v8Look,life#/');
  const host = document.createElement('div'); document.body.append(host);
  publishAuth({id: 'owner-a'});
  const render = async () => {
    const router = createHashRouter([
      {path: '/', element: <Home/>}, {path: '/calendar', element: <Calendar/>},
      {path: '/settings', element: <h1>{authOwner()} settings</h1>},
    ]), client = new QueryClient(), root = createRoot(host);
    await act(async () => root.render(<QueryClientProvider client={client}><SnackbarProvider>
      <RouterProvider router={router}/>
    </SnackbarProvider></QueryClientProvider>));
    return async () => {await act(async () => root.unmount()); router.dispose(); client.clear();};
  };
  let unmount = await render();
  try {
    const button = [...host.querySelectorAll('button')].find(button => button.textContent === 'Add to calendar');
    expect(button).toBeDefined();
    await act(async () => button!.click());
    await wait(() => expect(host.querySelector('[data-draft]')?.textContent).toBe(privateTitle));
    expect(host.querySelector('[data-draft]')?.getAttribute('data-start')).toBe(privateTime);
    const draftEntry = window.location.href, historyAfterOpen = JSON.stringify(window.history.state);

    if (transition === 'through browser history') {
      await unmount();
      unmount = async () => {};
      // Full-document navigation leaves the previous browser entry intact.
      window.history.pushState(null, '', '/lemma/?demo=0&flags=v7Shell,v8Look,life&document=next#/settings');
      publishAuth(null); publishAuth({id: 'owner-b'});
      unmount = await render();
      expect(host.textContent).toContain('owner-b settings');
      await act(async () => {window.history.back(); await new Promise(resolve => setTimeout(resolve, 30));});
      await wait(() => expect(window.location.href).toBe(draftEntry));
    } else await act(async () => {publishAuth(null); publishAuth({id: 'owner-b'});});

    expect(host.textContent).not.toContain(privateTitle);
    expect(host.innerHTML).not.toContain(privateTime);
    expect(historyAfterOpen).not.toContain(privateTitle);
    expect(historyAfterOpen).not.toContain(privateTime);
    expect(JSON.stringify(window.history.state)).not.toContain('calendarBlockDraft');
  } finally {await unmount(); host.remove();}
});
