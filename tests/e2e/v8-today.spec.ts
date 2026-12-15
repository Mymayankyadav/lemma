import {mkdirSync} from 'node:fs';
import {expect,test,type Page} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {liveTutorFixtureResponse,prepareLiveTutor} from './helpers/live-tutor';
import {DATE,NOW} from './v7-scenes';

const families = ['today-after','today-connected','today-empty','today-loading','today-error','life-today-hidden'] as const;
type Family = typeof families[number];
const zone = 'Asia/Kolkata';
const deadline = 'Problem set 6';
const approvalHost = 'lemma-notes.example';
const lemmaBar = 'Search or ask Lemma…';
const output = 'docs/v7/golden-candidates/v8';
const top = (page:Page) => page.locator('.v8-today-top');
const needs = (page:Page) => top(page).getByRole('region',{name:'Needs you',exact:true});
const next = (page:Page) => page.getByRole('region',{name:'Your next step',exact:true});
const refreshError = (page:Page) => top(page).getByText('Couldn’t refresh Today',{exact:true});

test.use({locale:'en-IN',timezoneId:zone});

async function openToday(page:Page, {family='today-after',v8=true,scheme='light'}:{
 family?:Family; v8?:boolean; scheme?:'light'|'dark';
}={}) {
 const empty = family==='today-empty';
 const connected = family==='today-connected'||family==='life-today-hidden';
 const {payload,projectId,cpId} = await prepareLiveTutor(page,true,{id:'99999999-9999-4999-8999-999999999999',setupZone:zone});
 const settings = payload['rpc/bootstrap'] as Record<string,unknown>;
 settings.time_zone=zone;
 const project = {id:projectId,slug:'logic',title:'Logic',goal:'Study implications',status:'active',style:'socratic',
  done:0,total:1,subject:{name:'Logic',glyph:'∫',hue:'amber'},current:{code:'CP1',title:'Implications',step:0,stepsTotal:1}};
 const checkpoint = {id:cpId,code:'CP1',title:'Implications',project_id:projectId,position:1,
  status:'in_progress',plan_state:'active',current_step_text:'Prove the converse'};
 const starts = `${DATE}T15:00:00+05:30`, ends = `${DATE}T15:45:00+05:30`;
 const block = {id:'77777777-7777-4777-8777-777777777777',title:'Analysis practice',starts_at:starts,ends_at:ends,
  status:'planned',kind:'study',project_id:projectId,checkpoint_id:cpId,subject_id:null,session_id:null,time_zone:zone,version:1};
 const expiry = `${DATE}T15:20:00+05:30`;
 const needsYou = {approvals:connected?[{id:'52100000-0000-4000-8000-000000000001',requestId:'52100000-0000-4000-8000-000000000002',
  sessionId:'52100000-0000-4000-8000-000000000003',host:approvalHost,request:'Read-only access to the analysis notes',expiresAt:expiry}]:[],
  drive:[{id:'52100000-0000-4000-8000-000000000004',task:'Check the analysis reading list',expiresAt:expiry}],
  bills:[{id:'52100000-0000-4000-8000-000000000005',label:'Electricity',dueOn:'2026-11-11',amountMinor:124000,version:1}],
  mailDeadlines:[{id:'52100000-0000-4000-8000-000000000006',title:deadline,detail:'Submission closes Wednesday',
   at:'2026-11-11T17:00:00+05:30',scheduleDate:null}],research:[],
  reading:{id:'52100000-0000-4000-8000-000000000007',title:'Topology notes',sectionId:'section-2',layer:'original'},
 };
 const home = {projects:empty?[]:[project],resume:null,due:empty?0:23,pendingProposals:empty?0:6,exam:{sittings:[]},
  life:empty?null:{rows:[{id:'delivery',kind:'delivery',title:'Notebook delivery',detail:'',at:null,minutes:null}]},
  money:empty?null:{hidden:false,blurAmounts:true,asOf:NOW.toISOString()},needsYou:empty?undefined:needsYou,
  todayWorkspace:{day:DATE,zone,blocks:empty?[]:[block],entries:[],active:null,topics:[],tasks:[],closed:false,
   lateDeadlines:0,planReleased:true,weekdaysConfigured:!empty,reviewOpen:false,reviewProjects:empty?[]:Array(20).fill('logic'),
   subjects:[],checkpointSources:{checkpoints:empty?[]:[checkpoint],cpConcepts:[],prereqs:[]}},
 };
 const device = {id:'88888888-8888-4888-8888-888888888888'};
 payload['rpc/life_workspace_home']=home;
 payload['rpc/life_workspace_boot']={home,settings,device,commands:[],checkpoint:120};
 payload['rpc/register_app_device']=device;
 payload['rpc/device_commands_recoverable']=[];
 payload['rpc/changes_since']={changes:[],nextCursor:120,reset:false};

 let releaseBoot = () => {};
 const boot = family==='today-loading'?new Promise<void>(resolve=>{releaseBoot=resolve;}):Promise.resolve();
 const requests:string[]=[];
 let failRefresh=false;
 await page.route('**/rest/v1/**',async route=>{
  const request=route.request(),resource=new URL(request.url()).pathname.split('/rest/v1/')[1];
  requests.push(resource);
  if (resource==='rpc/life_workspace_boot') await boot;
  if (resource==='rpc/life_workspace_setup') return route.fulfill({json:settings});
  if (resource==='rpc/life_workspace_home'&&failRefresh) {
   return route.fulfill({status:503,json:{code:'fixture_unavailable',message:'Unavailable'}});
  }
  return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)});
 });
 await page.route('**/functions/v1/**',route=>{
  const endpoint=new URL(route.request().url()).pathname;
  requests.push(endpoint);
  return route.fulfill({json:endpoint.endsWith('/mcp/agenda')?{released:true,agenda:null}:{}});
 });
 await setBetaTesting(page);
 await page.emulateMedia({colorScheme:scheme,reducedMotion:'reduce'});
 await page.addInitScript(({mode,hideLife})=>{
  localStorage.setItem('lemma.ui',JSON.stringify({mode}));
  localStorage.setItem('lemma.life.hide-on-today',hideLife?'1':'0');
 },{mode:scheme==='light'?'day':'night',hideLife:family==='life-today-hidden'});
 await page.clock.install({time:NOW});
 // V12: this spec tests the v8 look with Beta testing on, so it pins -v12Look (as OS-L50 pinned -v8Look).
 const flags=`v7Shell,v6Shell,life,money,reader,${v8?'v8Look,-v12Look':'-v8Look'},-universalSearch`;
 await page.goto(`/lemma/?demo=0&flags=${flags}#/`);
 await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
 return {
  requests,releaseBoot,
  async failNextRefresh() {
   failRefresh=true;
   const refresh=page.waitForRequest(request=>request.url().endsWith('/rpc/life_workspace_home'));
   await page.clock.fastForward(30_100);
   await refresh;
   await expect(refreshError(page)).toBeVisible();
  },
  recover(title:string) {
   needsYou.mailDeadlines[0].title=title;
   failRefresh=false;
  },
 };
}

for (const v8 of [true,false]) for (const viewport of [{width:390,height:844},{width:1180,height:820}]) {
 test(`OS-L52 live Today budgets with v8Look ${v8?'on':'off'} at ${viewport.width}px`,async({page})=>{
  await page.setViewportSize(viewport);
  const {requests}=await openToday(page,{v8,family:'today-connected'});
  // OS-F10 "one count": the round (20) is capped below the cards due (23), so the hero says both.
  await expect(next(page).getByRole('heading',{name:'Review 20 of 23 cards',exact:true})).toBeVisible();
  if (v8) await expect(needs(page).getByText(approvalHost,{exact:true})).toBeVisible();
  else await expect(top(page)).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  expect(requests).toContain('rpc/life_workspace_boot');
  expect(requests.length,`REST and Edge requests on entering Today: ${requests.join(', ')}`).toBeLessThanOrEqual(3);
  expect(await page.locator('*').count()).toBeLessThanOrEqual(1500);
 });
}

test('OS-L51 refreshes More attention after the live Today boot', async ({page}) => {
 const {requests}=await openToday(page,{family:'today-connected'});
 await expect(next(page).getByRole('heading',{name:'Review 20 of 23 cards',exact:true})).toBeVisible();
 await page.waitForLoadState('networkidle');
 expect(requests).not.toContain('rpc/life_sync_status');

 await page.clock.fastForward(5_100);
 await expect.poll(()=>requests).toContain('rpc/life_sync_status');
 await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
});

test('OS-L52 the Lemma bar is full width above the list and opens the existing Search sheet',async({page})=>{
 await openToday(page);
 const bar=top(page).getByRole('button',{name:lemmaBar,exact:true});
 const overview=next(page);
 await expect(bar).toBeVisible();
 await expect(needs(page)).toBeVisible();
 await expect(overview).toBeVisible();
 await expect(page.getByRole('main',{name:'Today'}).getByRole('heading',{level:1})).toHaveText('Today');
 await expect(top(page).getByRole('link',{name:'Settings',exact:true})).toHaveAttribute('href','#/settings');
 await expect(top(page).getByRole('button',{name:'Search',exact:true})).toHaveCount(0);
 await expect(top(page).getByText('Mon 9 Nov · 13:43',{exact:true})).toBeVisible();
 const [barBounds,topBounds,listBounds,overviewBounds]=await Promise.all([bar.boundingBox(),top(page).boundingBox(),needs(page).boundingBox(),overview.boundingBox()]);
 expect(barBounds?.height).toBe(48);
 expect(barBounds?.width).toBe(topBounds?.width);
 expect(listBounds!.y).toBeGreaterThanOrEqual(barBounds!.y+barBounds!.height);
 expect(overviewBounds!.y).toBeGreaterThanOrEqual(listBounds!.y+listBounds!.height);
 await bar.click();
 const field=page.getByRole('dialog',{name:'Search',exact:true}).getByRole('combobox',{name:'Search',exact:true});
 await expect(field).toBeFocused();
 await page.keyboard.press('Escape');
 await expect(field).toHaveCount(0);
 await expect(bar).toBeFocused();
});

test('OS-L52 initial loading shows shared skeleton rows, then Today',async({page})=>{
 const {releaseBoot}=await openToday(page,{family:'today-loading'});
 try {
  await expect(top(page).getByRole('heading',{name:'Today',exact:true,level:1})).toBeVisible();
  await expect(top(page).getByRole('status')).toHaveText('Loading Today');
  await expect(top(page).locator('.v8-skeleton')).toHaveCount(2);
  await expect(top(page).getByRole('button',{name:lemmaBar,exact:true})).toHaveCount(0);
 } finally {
  releaseBoot();
 }
 await expect(top(page).getByRole('button',{name:lemmaBar,exact:true})).toBeVisible();
 await expect(next(page).getByRole('heading',{name:'Review 20 of 23 cards',exact:true})).toBeVisible();
 await expect(top(page).getByText('Loading Today',{exact:true})).toHaveCount(0);
});

test('OS-L52 Retry refreshes a failed request while retaining cached Today',async({page})=>{
 const fixture=await openToday(page,{family:'today-error'});
 await expect(needs(page).getByText(deadline,{exact:true})).toBeVisible();
 await expect(next(page).getByRole('heading',{name:'Review 20 of 23 cards',exact:true})).toBeVisible();
 await fixture.failNextRefresh();
 await expect(top(page).getByText('Last updated 13:43',{exact:true})).toBeVisible();
 await expect(needs(page).getByText(deadline,{exact:true})).toBeVisible();
 await expect(next(page).getByRole('heading',{name:'Review 20 of 23 cards',exact:true})).toBeVisible();
 fixture.recover('Problem set 7');
 const retry=page.waitForRequest(request=>request.url().endsWith('/rpc/life_workspace_home'));
 await top(page).getByRole('button',{name:'Retry',exact:true}).click();
 await retry;
 await expect(refreshError(page)).toHaveCount(0);
 await expect(needs(page).getByText('Problem set 7',{exact:true})).toBeVisible();
});

test('OS-L52 first use shows one next step and omits the empty Needs you list',async({page})=>{
 await openToday(page,{family:'today-empty'});
 await expect(next(page).getByRole('heading',{name:'Plan your day',exact:true})).toBeVisible();
 await expect(next(page).getByRole('link')).toHaveCount(1);
 await expect(next(page).getByRole('link',{name:'Open calendar',exact:true})).toHaveAttribute('href',/#\/calendar\?view=day$/);
 await expect(needs(page)).toHaveCount(0);
 await expect(page.getByText('Three steps to your first study session.',{exact:true})).toHaveCount(0);
});

test('OS-L52 hiding Life removes its rows and keeps the other Needs you items',async({page})=>{
 await openToday(page,{family:'life-today-hidden'});
 await expect(needs(page).getByText(approvalHost,{exact:true})).toHaveCount(0);
 await expect(needs(page).getByText('Check the analysis reading list',{exact:true})).toHaveCount(0);
 await expect(needs(page).getByText(deadline,{exact:true})).toHaveCount(0);
 await expect(needs(page).getByText('Electricity',{exact:true})).toBeVisible();
 await expect(needs(page).getByText('Topology notes',{exact:true})).toBeVisible();
 await expect(page.getByRole('region',{name:'Life',exact:true})).toHaveCount(0);
});

for (const family of families) for (const viewport of [{width:390,height:844},{width:1180,height:820}]) {
 for (const scheme of ['light','dark'] as const) {
  const mode=scheme==='light'?'day':'night';
  const name=`${family}-${viewport.width}x${viewport.height}-${mode}`;
  test(`OS-L52 golden candidate ${name}`,async({page},testInfo)=>{
   await page.setViewportSize(viewport);
   const fixture=await openToday(page,{family,scheme});
   try {
    await expect(page.locator('html')).toHaveAttribute('data-v8','');
    await expect(top(page).getByRole('heading',{name:'Today',level:1,exact:true})).toBeVisible();
    if (family==='today-loading') await expect(top(page).getByRole('status')).toHaveText('Loading Today');
    else {
     await expect(top(page).getByRole('button',{name:lemmaBar,exact:true})).toBeVisible();
     await expect(next(page).getByRole('heading',{name:family==='today-empty'?'Plan your day':'Review 20 of 23 cards',exact:true})).toBeVisible();
     if (family==='today-connected') await expect(needs(page).getByText(approvalHost,{exact:true})).toBeVisible();
     if (family==='today-after'||family==='today-error') await expect(needs(page).getByText(deadline,{exact:true})).toBeVisible();
     if (family==='life-today-hidden') await expect(needs(page).getByText(deadline,{exact:true})).toHaveCount(0);
     await page.waitForLoadState('networkidle');
     if (family==='today-error') await fixture.failNextRefresh();
    }
    await page.evaluate(()=>document.fonts.ready);
    mkdirSync(output,{recursive:true});
    const path=`${output}/${name}.png`;
    await page.screenshot({path,animations:'disabled'});
    await testInfo.attach(name,{path,contentType:'image/png'});
   } finally {
    fixture.releaseBoot();
   }
  });
 }
}
