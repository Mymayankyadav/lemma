import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {getApi,type HomeSummary} from '../../../src/data';
import V7Today from '../../../src/features/home/v7/V7Today';
import {SnackbarProvider,UniversalBarProvider} from '../../../src/ui/v8';

let previousUrl:string,previousDemo:string|null,host:HTMLDivElement,root:Root,client:QueryClient;

beforeEach(()=>{
 previousUrl=window.location.href;
 previousDemo=sessionStorage.getItem('lemma.demo');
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
 vi.restoreAllMocks();
 vi.useRealTimers();
 vi.unstubAllGlobals();
});

function chooseDemo(profile='1') {
 window.history.replaceState(null,'',`?demo=${profile}&flags=v8Look,-life,-reader,-money`);
}

async function renderToday() {
 await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider>
  <UniversalBarProvider fallbackOpen={()=>{}}><V7Today/></UniversalBarProvider>
 </SnackbarProvider></MemoryRouter></QueryClientProvider>));
}

async function settle(assert:()=>void) {
 let failure:unknown;
 for (let attempt=0;attempt<50;attempt++) {
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  try {assert();return;}
  catch (error) {failure=error;}
 }
 throw failure;
}

const top = () => host.querySelector('.v8-today-top')!;

it('loads the bar and list, then retries a failed summary request with the cached overview visible',async()=>{
 chooseDemo();
 const summary={...await getApi().getHome(),due:4};
 let finishLoad!:(home:HomeSummary)=>void;
 const first=new Promise<HomeSummary>(resolve=>{finishLoad=resolve;});
 vi.spyOn(getApi(),'getHome').mockReturnValueOnce(first).mockRejectedValueOnce(new Error('Service unavailable'))
  .mockResolvedValue({...summary,due:5});
 await renderToday();
 expect(top().querySelector('h1')?.textContent).toBe('Today');
 expect(top().querySelectorAll('.v8-skeleton')).toHaveLength(2);
 expect(top().querySelector('[aria-hidden] .v8-skeleton')).not.toBeNull();
 expect(top().querySelector('.v8-universal-bar')).toBeNull();
 await act(async()=>finishLoad(summary));
 await settle(()=>expect(top().querySelector('.v8-today-needs')?.textContent).toContain('4 cards due'));
 const overview=host.querySelector('[aria-label="Your next step"]');
 expect(overview).not.toBeNull();
 expect(top().querySelector('.v8-skeleton')).toBeNull();
 expect(top().querySelector('.v8-universal-bar')).not.toBeNull();

 await act(async()=>client.refetchQueries({queryKey:['home'],exact:true}));
 await settle(()=>expect(top().querySelector('.v8-banner')?.textContent).toMatch(/Couldn’t refresh Today.*Last updated/));
 expect(top().querySelector('.v8-today-needs')?.textContent).toContain('4 cards due');
 expect(host.querySelector('[aria-label="Your next step"]')).toBe(overview);

 await act(async()=>top().querySelector<HTMLButtonElement>('.v8-banner button')!.click());
 await settle(()=>expect(top().querySelector('.v8-today-needs')?.textContent).toContain('5 cards due'));
 expect(top().querySelector('.v8-banner')).toBeNull();
});

it('shows one calendar action for a new owner and omits the empty list',async()=>{
 chooseDemo('first-use');
 await renderToday();
 await settle(()=>expect(host.querySelector('.v8-today-first h2')?.textContent).toBe('Plan your day'));
 const first=host.querySelector('.v8-today-first')!;
 expect(first.querySelectorAll('a,button')).toHaveLength(1);
 expect(first.querySelector('a')?.getAttribute('href')).toBe('/calendar?view=day');
 expect(top().querySelector('.v8-today-needs')).toBeNull();
 expect(host.querySelector('.v7-first-steps,.v7-today-tips')).toBeNull();
});
