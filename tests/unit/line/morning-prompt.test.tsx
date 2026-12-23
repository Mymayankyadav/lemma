import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter, useNavigate, type NavigateFunction} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {registerMorningPrompt} from '../../../src/app/line/barText';
import BarHost, {startPrompt} from '../../../src/app/line/BarHost';
import {CallPort} from '../../../src/app/line/useCall';
import type {Call, Calls} from '../../../src/data/line/calls';
import {briefRules, narrativePrompt} from '../../../src/features/life/brief/rules';

const flags = '/?flags=v7Shell,v8Look,v12Look,lineLook';
const morning = '/?view=morning';
const joined: Call = {status:'joined', id:'owner-call', assistant:'claude'};
const draft = 'What should I work on first?';
let host: HTMLDivElement, root: Root, navigate: NavigateFunction;
const cleanup: (() => void)[] = [];
beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  history.replaceState(null,'',flags);
});
afterEach(() => {
  act(() => root.unmount());
  for (const clear of cleanup.splice(0)) clear();
  host.remove();
  history.replaceState(null,'','/');
});

function brief(due: number) {
  return briefRules({period:'morning', now:new Date('2026-12-23T04:00Z'), zone:'Asia/Kolkata',
    due, daily:[], entries:[], blocks:[], rows:[{
      id:'parcel', kind:'delivery', title:'Private shop', summary:'Private mail from Ravi', source:null,
      occurred_at:'2026-12-23T01:00Z',
    }]});
}
function fixture(at = morning, initial: Call = joined, subject?: string, web?: boolean) {
  const sent: string[] = [];
  let current = initial;
  const port: Calls = {
    owner: async request => {
      if (request.p_op === 'send') {
        sent.push(request.p_words);
        current = {...current,line:{id:'line-'+sent.length, words:request.p_words, place:request.p_place, taken:false}};
      }
      return current;
    },
    wake: vi.fn(),
  };
  function Page() {
    navigate = useNavigate();
    return <BarHost subject={subject} web={web} placeholder="Shorter tomorrow"/>;
  }
  const render = () => act(async () => root.render(<MemoryRouter initialEntries={[at]}>
    <CallPort.Provider value={port}><Page/></CallPort.Provider>
  </MemoryRouter>));
  const type = (words: string) => act(() => startPrompt(words));
  const send = () => host.querySelector<HTMLButtonElement>('[data-part="bar-send"]')!;
  const submit = () => act(async () => send().click());
  return {render, type, send, submit, sent, port};
}

it('reads the current totals once at Send and compares a pending line to the unchanged draft', async () => {
  const f = fixture();
  let report = brief(2);
  const read = vi.fn(() => narrativePrompt(report));
  cleanup.push(registerMorningPrompt(read));
  await f.render();
  f.type(draft);
  expect(read).not.toHaveBeenCalled();
  expect(f.sent).toEqual([]);
  report = brief(13);
  await f.submit();
  expect(f.sent).toEqual([narrativePrompt(report)+'\n\n'+draft]);
  expect(f.sent[0]).not.toMatch(/Private shop|Private mail|Ravi/);
  await f.render();
  await f.render();
  expect(host.querySelector('textarea')?.value).toBe(draft);
  expect(f.send().disabled).toBe(true);
  await f.submit();
  expect(f.sent).toHaveLength(1);
  expect(read).toHaveBeenCalledTimes(1);
  f.type('A different question');
  expect(f.send().disabled).toBe(false);
  await act(async () => { await navigate('/'); });
  await f.submit();
  expect(f.sent[1]).toBe('A different question');
  expect(read).toHaveBeenCalledTimes(1);
});

it('holding an unjoined draft never reads a brief, sends a line or wakes anyone', async () => {
  const f = fixture(morning,{status:'none'});
  const read = vi.fn(() => 'Do not include this');
  cleanup.push(registerMorningPrompt(read));
  await f.render();
  f.type(draft);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-part="bar-action"]')!.click());
  expect(f.sent).toEqual([]);
  expect(read).not.toHaveBeenCalled();
  expect(f.port.wake).not.toHaveBeenCalled();
});

it.each(['/', '/?view=aim', '/?view=list', '/?view=thing', '/study', '/life', '/browser',
  '/calendar?view=morning', '/?view=morning&section=widgets', '/?view=morning&section=workflows'])(
  'sends the draft alone from %s', async route => {
    const f = fixture(route);
    const read = vi.fn(() => 'Morning totals');
    cleanup.push(registerMorningPrompt(read));
    await f.render();
    f.type(draft);
    await f.submit();
    expect(f.sent).toEqual([draft]);
    expect(read).not.toHaveBeenCalled();
  },
);

it('keeps the existing research subject without a morning prefix', async () => {
  const f = fixture(morning,joined,'The subject');
  const read = vi.fn(() => 'Morning totals');
  cleanup.push(registerMorningPrompt(read));
  await f.render();
  f.type(draft);
  await f.submit();
  expect(f.sent).toEqual(['The subject\n\n'+draft]);
  expect(read).not.toHaveBeenCalled();
});

it('clears a leaving page without clearing a newer registration', async () => {
  const f = fixture();
  const remove = registerMorningPrompt(() => 'Old');
  const current = registerMorningPrompt(() => 'Current');
  cleanup.push(current);
  remove();
  await f.render();
  f.type('First');
  await f.submit();
  current();
  f.type('Next');
  await f.submit();
  expect(f.sent).toEqual(['Current\n\nFirst','Next']);
});

it('never uses contextual text with the feature off', async () => {
  history.replaceState(null,'','/');
  const f = fixture();
  const read = vi.fn(() => 'Morning totals');
  cleanup.push(registerMorningPrompt(read));
  await f.render();
  f.type(draft);
  await f.submit();
  expect(f.sent).toEqual([draft]);
  expect(read).not.toHaveBeenCalled();
});
