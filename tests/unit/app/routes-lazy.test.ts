import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {createMemoryRouter} from 'react-router';
import * as flags from '../../../src/flags';
import * as preferences from '../../../src/app/surfaceBeta';
import {lazyRoute} from '../../../src/app/lazyRoute';
import {routeModule, v7Modules} from '../../../src/app/v7/routeScreens';

// FIX #632: legacy Today must not parse unrelated pages before its first goal.
const routes=readFileSync('src/app/routes.tsx','utf8');
const screens=[
 ['/', 'home'], ['/projects','projects'], ['/projects/new','new-project'], ['/p/:slug','project'],
 ['/p/:slug/cp/:code','checkpoint'], ['/s/:slug/:n','session'], ['/proposals','proposals'],
 ['/proposals/:id','plan-proposal'], ['/review','review'], ['/review/run','review-run'],
 ['/review/done','review-done'], ['/cards','cards'], ['/cards/:no','card'], ['/atlas','atlas'],
 ['/insights','insights'], ['/settings','settings'], ['/connections','security/ConnectionsPage',true], ['/sign-in','sign-in'], ['/kit','kit'],
 ['/life','life'], ['/life/activity','life'], ['/life/mail','life/Mail',true], ['/life/money','life'],
 ['/life/browser','life/NavigationPages',true], ['/more','life/NavigationPages',true],
 ['/insights/life','life/Progress',true], ['/life/weekly','life/brief'],
 ['/life/web','life/web'], ['/life/memory','life/memory'],
] as const;

describe('FIX #632: Today entry does not eagerly import unrelated routes',()=>{
 it('lazily imports every alternate-shell screen through its canonical route',()=>{
  const paths=readFileSync('src/features/projects/Page.tsx','utf8');
  expect(paths).toContain("void import('../cards/Page').catch(()=>{})");
  for(const [path,feature,moduleFile] of screens){
   const target = '../features/'+feature+(moduleFile?'':'/Page');
   const declaration = routes.split('\n').find(line=>line.includes(`lazyRoute('${path}',`));
   expect(declaration,feature).toContain(`createLazyModule(()=>import('${target}')`);
   expect(routes,feature).not.toContain("from '"+target+"'");
  }
 });
 it('preserves all canonical paths',()=>{
  const declared=[...routes.matchAll(/(?:lazyRoute|eagerRoute)\('([^']+)'/g)].map(match=>match[1]);
  const paths=new Set(declared);
  expect(declared).toHaveLength(paths.size);
  expect([...paths]).toEqual([...screens.flatMap(([path])=>path==='/more'?[path,'/browser','/more/notebook','/more/availability/:feature']:path==='/'?[path,'/study']:[path]),'/read']);
  expect(routes).not.toContain('<Suspense');
 });
 it('warms the Browser and More workspace chunks only when both navigation flags are enabled',()=>{
  let enabled: readonly string[]=['v7Shell','v8Look','osNav'];
  const check=vi.spyOn(flags,'isFlagOn').mockImplementation(name=>enabled.includes(name));
  try{
   expect(routeModule('/browser')).toBe(v7Modules.browser);
   expect(routeModule('/more')).toBe(v7Modules.more);
   expect(routeModule('/more/notebook')).toBe(v7Modules.notebook);
   expect(routeModule('/more/availability/money')).toBe(v7Modules.availability);
   for(const flag of ['v7Shell','v8Look','osNav']){
    enabled=['v7Shell','v8Look','osNav'].filter(name=>name!==flag);
    expect(routeModule('/browser')).toBeUndefined();
    expect(routeModule('/more')).toBeUndefined();
    expect(routeModule('/more/notebook')).toBeUndefined();
    expect(routeModule('/more/availability/money')).toBeUndefined();
   }
   const modules=readFileSync('src/app/v7/routeScreens.ts','utf8');
   for(const screen of ['Page','More','Notebook','Availability']){
    expect(modules).toContain("createLazyModule(()=>import('../../features/browser-hub/"+screen+"'))");
    expect(modules).not.toContain("from '../../features/browser-hub/"+screen+"'");
   }
  }finally{check.mockRestore();}
 });
});

describe('route loading with a pending screen module',()=>{
 afterEach(()=>{preferences.setSurfaceBeta(false);vi.restoreAllMocks();});
 it.each([
  {shell:'legacy',v7:false,beta:false,foundations:false,waits:true},
  {shell:'v7 with Beta testing',v7:true,beta:true,foundations:false,waits:true},
  {shell:'v7 with Beta testing off',v7:true,beta:false,foundations:false,waits:false},
  {shell:'legacy with Beta selected',v7:false,beta:true,foundations:false,waits:true},
 ])('$shell follows its loading preference',async({v7,beta,waits})=>{
  vi.spyOn(flags,'isFlagOn').mockImplementation(name=>name==='v7Shell'&&v7);
  preferences.setSurfaceBeta(beta);
  const Screen=()=>null;
  let resolve!:()=>void;
  const module=new Promise<{default:typeof Screen}>(done=>{resolve=()=>done({default:Screen});});
  const read=vi.fn(()=>module);
  const detail=lazyRoute('/detail',{read});
  expect(detail.errorElement).toBeTruthy();
  const router=createMemoryRouter([{path:'/',Component:Screen},detail]);
  try{
   const navigation=router.navigate('/detail');
   if(waits){
    await vi.waitFor(()=>expect(read).toHaveBeenCalledOnce());
    expect(router.state.location.pathname).toBe('/');
    expect(router.state.navigation.state).toBe('loading');
   }else{
    await navigation;
    expect(read).not.toHaveBeenCalled();
   }
   resolve();
   await navigation;
   expect(router.state.location.pathname).toBe('/detail');
  }finally{resolve();router.dispose();}
 });
 it('uses a successful intent import rather than reading the route chunk again',async()=>{
  vi.spyOn(flags,'isFlagOn').mockImplementation(name=>name==='v7Shell');
  preferences.setSurfaceBeta(true);
  const Screen=()=>null;
  const read=vi.fn(async()=>({default:Screen}));
  const router=createMemoryRouter([{path:'/',Component:Screen},lazyRoute('/detail',{read,peek:()=>({default:Screen})})]);
  try{
   await router.navigate('/detail');
   expect(router.state.location.pathname).toBe('/detail');
   expect(read).not.toHaveBeenCalled();
  }finally{router.dispose();}
 });
});
