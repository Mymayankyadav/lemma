import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router';
import {afterEach,expect,it,vi} from 'vitest';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import {startRun,advanceGrade,getRun,pauseRun} from '../../../src/features/review-run/v6/adapter';
import RoundCompleteV7 from '../../../src/features/review-done/v7/RoundCompleteV7';
import type {ReviewItem,Rating} from '../../../src/data/types';
const bag=vi.hoisted(()=>({api:null as DemoAdapter|null}));
vi.mock('../../../src/data',()=>({getApi:()=>bag.api}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{ui:{},timeZone:'UTC'}}),useDeckTree:()=>({data:[]}),useReviewItems:()=>({data:[]})}));
vi.mock('../../../src/platform/permissions',()=>({offerNotificationsOnce:()=>{}}));
vi.mock('../../../src/ui/v7/haptics',()=>({haptic:()=>{}}));
vi.mock('../../../src/ui/v7/sounds',()=>({soundsOn:()=>false,playSound:()=>{}}));
afterEach(()=>{vi.useRealTimers();sessionStorage.clear();localStorage.clear();bag.api=null});
const filter={decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false};
const input={selectedDeckIds:[],filters:{},cardBudget:3,minuteBudget:10,schedulerVersion:'fsrs-v6',settingsVersion:1};
it.each(['one run','overlapping second run','paused first run'])('%s measures only graded review receipts in its saved run',async mode=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});window.scrollTo=()=>{};sessionStorage.setItem('lemma.demo','1');
 vi.useFakeTimers({toFake:['Date']});const clock=(seconds:number)=>vi.setSystemTime(new Date(Date.UTC(2026,11,2,9,0,seconds)));clock(0);
 const seed=structuredClone(demoSeedFixture);seed.reviews=[];bag.api=new DemoAdapter({fixture:seed,now:()=>Date.now(),timeZone:'UTC'});
 const all=await bag.api.getReviewItems(filter);expect(all.length).toBeGreaterThanOrEqual(3);
 let a=await startRun(input,[all[0],all[1]]);
 async function record(card:ReviewItem,rating:Rating,durationMs:number){return (await bag.api!.recordReview({cardId:card.cardId,rating,confidence:null,durationMs,next:card.state})).reviewId}
 clock(10);const first=await record(all[0],3,3000);a=await advanceGrade(a,a.items[0].id,first);
 if(mode==='paused first run')a=await pauseRun(a);
 let unrelated:null|number=null;
 if(mode!=='one run'){clock(15);const b=await startRun(input,[all[2]]);unrelated=await record(all[2],1,35000);await advanceGrade(b,b.items[0].id,unrelated);}
 if(mode!=='paused first run'){clock(45);const second=await record(all[1],4,7000);a=await advanceGrade(a,a.items[1].id,second)}
 expect((await getRun(a.id))!.items.filter(x=>x.state==='graded').map(x=>x.reviewId)).not.toContain(unrelated);
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}}),host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 try{
 await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/review/done?run='+a.id]}><RoundCompleteV7/></MemoryRouter></QueryClientProvider>));
 await vi.waitFor(async()=>{await act(async()=>{await new Promise(r=>setTimeout(r,10))});expect(host.querySelector('[aria-label="How the round went"]')).toBeTruthy()});
 const values=Array.from(host.querySelectorAll('.v7-rc-tiles .v7-figure-m'),e=>e.textContent),bar=host.querySelector('.v7-rc-bar')?.getAttribute('aria-label');
 console.log('actual saved receipt summary',JSON.stringify({mode,receiptIds:a.items.filter(x=>x.state==='graded').map(x=>x.reviewId),unrelated,values,bar}));
 expect(values).toEqual(mode==='paused first run'?['1','0:03','100%']:['2','0:10','100%']);
 }finally{await act(async()=>root.unmount());host.remove();client.clear()}
});
