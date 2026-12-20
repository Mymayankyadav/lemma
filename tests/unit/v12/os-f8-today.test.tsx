import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {setSurfaceBeta} from '../../../src/app/surfaceBetaPreference';
import V7Today from '../../../src/features/home/v7/V7Today';
import {reviewRoundTitle,v12BlockLine,v12Minutes,v12StepLine,v12TodayDate,wrapUpLine} from '../../../src/features/home/v7/v12Today';
import {SnackbarProvider,UniversalBarProvider} from '../../../src/ui/v8';
import {DemoAdapter} from '../../../src/data/demo/adapter';
import {createDemoStudyApi} from '../../../src/data/study/demo';

// OS-F8 VP10 (Q20): Today's body follows the frame today-after under v12 (Beta on), and stays as it was without v12.
let previousUrl:string,previousDemo:string|null,previousBeta:string|null,host:HTMLDivElement,root:Root,client:QueryClient;

beforeEach(()=>{
 previousUrl=window.location.href;
 previousDemo=sessionStorage.getItem('lemma.demo');
 previousBeta=localStorage.getItem('lemma.v7.beta-testing');
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.useFakeTimers({toFake:['Date']});
 vi.setSystemTime(new Date('2026-11-09T13:43:00+05:30'));
 host=document.createElement('div');
 document.body.append(host);
 root=createRoot(host);
 client=new QueryClient({defaultOptions:{queries:{retry:false}}});
});

afterEach(async()=>{
 await act(async()=>root.unmount());
 client.clear();
 host.remove();
 window.history.replaceState(null,'',previousUrl);
 if (previousDemo===null) sessionStorage.removeItem('lemma.demo');
 else sessionStorage.setItem('lemma.demo',previousDemo);
 setSurfaceBeta(previousBeta==='1');
 if (previousBeta===null) localStorage.removeItem('lemma.v7.beta-testing');
 document.documentElement.removeAttribute('data-v12');
 vi.restoreAllMocks();
 vi.useRealTimers();
 vi.unstubAllGlobals();
});

async function renderToday(flags:string) {
 setSurfaceBeta(true);
 window.history.replaceState(null,'',`?demo=1&flags=${flags}`);
 await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider>
  <UniversalBarProvider fallbackOpen={()=>{}}><V7Today/></UniversalBarProvider>
 </SnackbarProvider></MemoryRouter></QueryClientProvider>));
}

async function settle(assert:()=>void) {
 let failure:unknown;
 for (let attempt=0;attempt<60;attempt++) {
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  try {assert();return;}
  catch (error) {failure=error;}
 }
 throw failure;
}

describe('the words of the v12 Today body',()=>{
 it('distinguishes a capped review round from its due badge',()=>{
  expect(reviewRoundTitle(20,23)).toBe('Review 20 of 23 cards');
  expect(reviewRoundTitle(23,23)).toBe('Review 23 cards');
  expect(reviewRoundTitle(1,1)).toBe('Review 1 card');
 });
 it('wraps up the day with a duration rather than a repeated action label',()=>{
  expect(wrapUpLine(65)).toBe('1 h 5 min studied · look back, set up tomorrow');
 });
 for (const flags of ['v8Look,v12Look','v8Look,-v12Look']) it('wraps up today in '+flags,async()=>{
  vi.setSystemTime(new Date('2026-11-09T22:00:00+05:30'));
  // Today falls back to the device zone; pin it so 22:00 is evening on a UTC runner (CI) as on a phone in India.
  const resolved=Intl.DateTimeFormat.prototype.resolvedOptions;
  const zone=vi.spyOn(Intl.DateTimeFormat.prototype,'resolvedOptions').mockImplementation(function(this:Intl.DateTimeFormat){
   return {...resolved.call(this),timeZone:'Asia/Kolkata'};
  });
  // OS-F10 Now card priority: cards due (4) come before the evening wrap-up (7), so wrap up with nothing due.
  const home=DemoAdapter.prototype.getHome;
  vi.spyOn(DemoAdapter.prototype,'getHome').mockImplementation(async function(this:DemoAdapter){return {...await home.call(this),due:0};});
  try {
   // "Evening with study done": 50 minutes logged tonight (21:00-21:50 in Asia/Kolkata).
   window.history.replaceState(null,'','?demo=1');
   await createDemoStudyApi().createManualStudyEntry({intent:'Evening proofs',intervals:[{kind:'focus',start:'2026-11-09T15:30:00.000Z',end:'2026-11-09T16:20:00.000Z'}]});
   await renderToday(flags+',life,reader,-money');
   await settle(()=>{
    const hero=host.querySelector('[aria-label="Your next step"]')!;
    expect(hero.querySelector('h2')?.textContent).toBe('Wrap up today');
    expect(hero.textContent).toContain('studied · look back, set up tomorrow');
    expect([...hero.querySelectorAll('a')].find(a=>a.textContent==='Close the day')?.getAttribute('href')).toBe('/today/close');
   });
  } finally { zone.mockRestore(); }
 });
 it('puts due cards before the evening wrap-up (OS-F10 Now priority 4 before 7)',async()=>{
  vi.setSystemTime(new Date('2026-11-09T22:00:00+05:30'));
  const resolved=Intl.DateTimeFormat.prototype.resolvedOptions;
  const zone=vi.spyOn(Intl.DateTimeFormat.prototype,'resolvedOptions').mockImplementation(function(this:Intl.DateTimeFormat){
   return {...resolved.call(this),timeZone:'Asia/Kolkata'};
  });
  try {
   await renderToday('v8Look,v12Look,life,reader,-money');
   await settle(()=>{
    const hero=host.querySelector('[aria-label="Your next step"]')!;
    expect(hero.querySelector('h2')?.textContent).toMatch(/^Review \d+ (of \d+ )?cards?$/);
    expect(hero.textContent).not.toContain('Wrap up today');
   });
  } finally { zone.mockRestore(); }
 });
 it('writes the dateline, the next step line and the next block line as the frame does',()=>{
  expect(v12TodayDate(new Date('2026-11-09T08:13:00Z'),'Asia/Kolkata')).toBe('Monday, 9 November');
  expect(v12TodayDate(new Date('2026-11-09T20:00:00Z'),'Asia/Kolkata')).toBe('Tuesday, 10 November');
  expect(v12Minutes(1)).toBe('1 minute');
  expect(v12Minutes(65)).toBe('1 h 5 min');
  expect(v12StepLine(9,{clock:'15:00',busy:false})).toBe('About 9 minutes, before your 15:00 study block.');
  expect(v12StepLine(20,{clock:'3:00 PM',busy:true})).toBe('About 20 minutes, before your 3:00 PM commitment.');
  expect(v12StepLine(9)).toBe('About 9 minutes.');
  expect(v12StepLine(undefined)).toBeNull();
  expect(v12BlockLine({startsAt:'2026-11-09T09:30:00Z',endsAt:'2026-11-09T10:20:00Z',kind:'study'})).toBe('50 min · Planned study');
  expect(v12BlockLine({startsAt:'2026-11-09T09:30:00Z',endsAt:'2026-11-09T10:30:00Z',kind:'busy'})).toBe('1 h · Busy');
 });
});

describe('v12 Today (frame today-after)',()=>{
 it('opens on the date and Schedule, then the search field and the grid of cards in the frame’s order',async()=>{
  await renderToday('v8Look,v12Look,life,reader,lifeBriefing,-money');
  await settle(()=>expect(host.querySelector('.v12-today-grid')).not.toBeNull());
  const main=host.querySelector('main')!;
  expect(main.hasAttribute('data-v12-today')).toBe(true);
  expect(host.textContent).not.toContain('Study details');
  const dateline=host.querySelector('.v12-today-dateline')!;
  expect(dateline.querySelector('span')?.textContent).toMatch(/^[A-Z][a-z]+day, \d{1,2} [A-Z][a-z]+$/);
  expect(dateline.querySelector('a')?.textContent).toBe('Schedule');
  expect(dateline.querySelector('a')?.getAttribute('href')).toBe('/calendar');
  expect(host.querySelector('[data-today-lemma-bar] .v8-universal-placeholder')?.textContent).toBe('Search Lemma and the web');

  const grid=host.querySelector('.v12-today-grid')!;
  const cards=[...grid.children].filter(card=>card.tagName!=='DIALOG');
  const focus=cards[0];
  expect(focus.getAttribute('aria-label')).toBe('Your next step');
  expect(focus.querySelector('.v12-today-eyebrow')?.textContent).toBe('Now');
  expect(focus.querySelector('h2')?.textContent).not.toBe('');
  expect(focus.querySelector('.v12-today-primary')).not.toBeNull();
  // Needs you comes straight after the next step, with View all beside its heading.
  await settle(()=>expect(grid.querySelector('.v12-today-needs')).not.toBeNull());
  const needs=grid.querySelector('.v12-today-needs')!;
  expect([...grid.children].indexOf(needs)).toBeGreaterThan([...grid.children].indexOf(focus));
  expect(needs.querySelector('.v12-today-card-top h2')?.textContent).toBe('Needs you');
  expect(needs.querySelector('.v12-today-card-top button')?.textContent).toBe('See all');
  expect(needs.querySelector('.v8-list-leading')).not.toBeNull();
  expect(needs.querySelector('.v8-today-needs-status')).toBeNull();

  expect(grid.querySelector('.v12-today-goals')).toBeNull();
  expect(grid.querySelector('[aria-label="Your spaces"]')).toBeNull();
  expect(grid.querySelector('[aria-label="Your day"]')).not.toBeNull();
  expect(grid.querySelector('[aria-label="Your paths"]')).not.toBeNull();

  // The strip, the targets, Continue, the Life card and the desktop day grid are not in the frame.
  expect(host.querySelector('.v7-ruler-card, .v7-today-strip-card')).toBeNull();
  expect(host.querySelector('.v7-today-continue')).toBeNull();
  expect([...host.querySelectorAll('button')].some(button=>button.textContent==='Daily targets')).toBe(false);
  expect(host.querySelector('.v7-today-life')).toBeNull();
  expect(host.querySelector('.v7-today-desktop-grid')).toBeNull();
 });

 it('does not offer Morning brief when the brief is off',async()=>{
  await renderToday('v8Look,v12Look,life,reader,-lifeBriefing,-money');
  await settle(()=>expect(host.querySelector('[aria-label="Your day"]')).not.toBeNull());
  expect([...host.querySelectorAll('button')].some(button=>button.textContent?.includes('Morning brief'))).toBe(false);
  expect(host.querySelector('[aria-label="Your spaces"]')).toBeNull();
 });

 it('leaves the v8 body as it was without v12',async()=>{
  await renderToday('v8Look,-v12Look,life,reader,lifeBriefing,-money');
  await settle(()=>expect(host.querySelector('[aria-label="Your next step"]')).not.toBeNull());
  expect(host.querySelector('.v12-today-grid')).toBeNull();
  expect(host.querySelector('main')?.hasAttribute('data-v12-today')).toBe(false);
  expect(host.querySelector('.v12-today-dateline')).toBeNull();
  expect(host.querySelector('[data-today-lemma-bar] .v8-universal-placeholder')?.textContent).toBe('Search or ask Lemma…');
  expect(host.querySelector('.v7-loop-ribbon')).not.toBeNull();
  expect(host.textContent).not.toContain('Study details');
  expect([...host.querySelectorAll('button')].some(button=>button.textContent==='Morning brief')).toBe(true);
 });
});
