import {expect,test} from '@playwright/test';
import type {SearchDocument} from '../../src/data/search/searchEverything';
import {liveTutorFixtureResponse,prepareLiveTutor} from './helpers/live-tutor';
import {enableSurfaceBeta} from './helpers/surface-preview';

// Element screenshots enclose the clip in whole CSS pixels before applying device scale.
const clipSize=(start:number,length:number,scale:number)=>
 (Math.ceil(start+length-0.001)-Math.floor(start+0.001))*scale;

for(const viewport of [{name:'phone',width:390,height:844},{name:'wide',width:1180,height:820}]){
 for(const theme of ['day','night'] as const){
  test(`OS-F5 Lemma bar ${viewport.name} ${theme}: groups, keyboard, Back and screenshot`,async({page})=>{
   await page.setViewportSize(viewport);
   await page.emulateMedia({colorScheme:theme==='day'?'light':'dark',reducedMotion:'reduce'});
   await page.addInitScript(mode=>localStorage.setItem('lemma.ui',JSON.stringify({mode,family:'warm'})),theme);
   await page.clock.setFixedTime(new Date('2026-12-09T05:30:00Z'));
   await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch#/');
   await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
   await page.keyboard.press('Control+k');
   const bar=page.getByRole('dialog',{name:'Lemma bar'}),field=bar.getByRole('combobox',{name:'Search'});
   await expect(field).toBeFocused();
   await field.fill('12% of 4,850');
   await expect(bar.getByRole('group',{name:'Answers, 1 result'})).toBeVisible();
   await expect(bar.getByRole('option').first()).toContainText('582');
   await expect(bar.getByRole('option').last()).toContainText('Ask');
   await expect(bar.getByRole('group',{name:'Web, 1 result'})).toBeVisible();
   await expect(page.locator('html')).toHaveAttribute('data-theme',theme==='day'?'graph':'graph-night');
   const scale=await page.evaluate(async()=>{await document.fonts.ready;return window.devicePixelRatio;});
   const rect=await bar.boundingBox();
   expect(rect?.width).toBe(viewport.name==='phone'?390:640);
   if(viewport.name==='phone')expect(rect?.height).toBe(844);
   // The capture is attached for visual review; layout, row geometry and theme are asserted alongside it.
   // It can run on CI's browser without inventing or overwriting an Owner-approved golden image.
   const capture=await bar.screenshot({animations:'disabled'});
   expect(capture.readUInt32BE(16)).toBe(clipSize(rect!.x,rect!.width,scale));
   expect(capture.readUInt32BE(20)).toBe(clipSize(rect!.y,rect!.height,scale));
   const row=await bar.getByRole('option').first().boundingBox();
   expect(row?.height).toBe(56);
   await test.info().attach(`lemma-bar-${viewport.name}-${theme}.png`,{body:capture,contentType:'image/png'});
   await field.press('Tab');
   await expect(bar.getByRole('button',{name:'All',exact:true})).toBeFocused();
   await page.keyboard.press('Tab');
   await expect(bar.getByRole('button',{name:'Web',exact:true})).toBeFocused();
   await field.focus();
   await field.fill('/settings privacy');
   await expect(bar.getByRole('group',{name:'Commands, 1 result'})).toBeVisible();
   await field.press('Enter');
   await expect(page).toHaveURL(/#\/settings\?section=privacy$/);
   await expect(page.getByRole('button',{name:'Clear search history'})).toBeVisible();
   await page.goBack();
   await expect(field).toBeFocused();
   await expect(field).toHaveValue('/settings privacy');
   await field.press('Escape');
   await expect(bar).toBeHidden();
   await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  });
 }
}

test('OS-F5 flag off retains the existing search sheet',async({page})=>{
 await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,-universalSearch#/');
 await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
 await page.keyboard.press('Control+k');
 await expect(page.getByRole('dialog',{name:'Search',exact:true})).toBeVisible();
 await expect(page.getByRole('group',{name:'Search scopes'})).toHaveCount(0);
});

test('OS-L47 Lemma bar opens Research setup with the question only when enabled',async({page})=>{
 const {payload}=await prepareLiveTutor(page);
 await page.route('**/rest/v1/**',route=>{
  const request=route.request();
  const resource=new URL(request.url()).pathname.split('/rest/v1/')[1];
  return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)});
 });
 const route='/lemma/?demo=0&flags=v7Shell,v6Shell,universalSearch,-v8Look,';
 const question='How is copper recycled?';
 const bar=page.getByRole('dialog',{name:'Lemma bar',exact:true});
 const search=bar.getByRole('combobox',{name:'Search',exact:true});
 const command=bar.getByRole('option',{name:/Research “How is copper recycled\?” with Claude/});

 await page.goto(route+'-researchRuns#/p/logic');
 await page.getByRole('button',{name:'Search',exact:true}).click();
 await search.fill('/research '+question);
 await expect(command).toHaveCount(0);

 await page.goto(route+'researchRuns#/p/logic');
 await page.getByRole('button',{name:'Search',exact:true}).click();
 await search.fill('/research '+question);
 await expect(command).toBeVisible();
 await search.press('Enter');
 await expect(page).toHaveURL(/#\/read\?research=1&new=1$/);
 await expect(page.getByRole('textbox',{name:'Question',exact:true})).toHaveValue(question);
 await expect(bar).toBeHidden();
 await page.getByRole('button',{name:'Undo',exact:true}).click();
 await expect(page).toHaveURL(/#\/p\/logic$/);
});

test('OS-F5 the v8 Today slot opens the Lemma bar and regains focus when it closes',async({page})=>{
 await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,v8Look,universalSearch#/');
 const today=page.getByRole('main',{name:'Today',exact:true});
 const opener=today.getByRole('button',{name:'Search or ask Lemma…',exact:true});
 await opener.click();
 const bar=page.getByRole('dialog',{name:'Lemma bar',exact:true});
 const field=bar.getByRole('combobox',{name:'Search',exact:true});
 await expect(field).toBeFocused();
 await field.fill('12% of 4,850');
 await expect(bar.getByRole('option').first()).toContainText('582');
 await field.press('Escape');
 await expect(bar).toBeHidden();
 await expect(opener).toBeFocused();
});

test('OS-F5 account source search focuses the result and Back restores the Lemma bar',async({page})=>{
 await enableSurfaceBeta(page);
 const {owner,projectId,payload}=await prepareLiveTutor(page);
 const id='77777777-7777-4777-8777-777777777777';
 const title='Implication practice handout',query='sheet seven';
 const destination=`/p/logic?tab=sources&source=${id}`;
 const createdAt='2026-12-08T12:00:00Z';
 payload.sources=[{id,user_id:owner,project_id:projectId,title,short:query,filename:'practice.pdf',
  kind:'notes',status:'ready',page_count:2,has_text:true,created_at:createdAt}];
 const result:SearchDocument={kind:'source',ref_id:id,title,snippet:'practice.pdf «sheet» «seven»',
  url:destination,host:null,updated_at:createdAt,score:.8};
 await page.route('**/rest/v1/**',route=>{
  const request=route.request();
  const resource=new URL(request.url()).pathname.split('/rest/v1/')[1];
  if(resource==='rpc/search_everything'){
   expect(request.postDataJSON()).toEqual({q:query,kinds:null,lim:40});
   return route.fulfill({json:[result]});
  }
  return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)});
 });

 await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,-v8Look,uiRepairV1,-money#/p/logic');
 await page.getByRole('button',{name:'Search',exact:true}).click();
 const bar=page.getByRole('dialog',{name:'Lemma bar',exact:true});
 const field=bar.getByRole('combobox',{name:'Search',exact:true});
 await field.fill(query);
 const source=bar.getByRole('group',{name:'Lemma, 1 result'}).getByRole('option',{name:new RegExp(title)});
 await expect(source).toBeVisible();
 await source.click();
 await expect(page).toHaveURL(url=>url.hash===`#${destination}`);
 const heading=page.getByRole('heading',{name:title,exact:true});
 await expect(heading).toBeVisible();
 await expect(heading).toBeFocused();

 await page.goBack();
 await expect(field).toHaveValue(query);
 await expect(field).toBeFocused();
 await expect(source).toHaveAttribute('aria-selected','true');
 await field.press('Enter');
 await expect(heading).toBeFocused();
 const history=await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('lemma.v7.search-history:'))
  .map(key=>localStorage.getItem(key)));
 expect(history.join(' ')).not.toContain(title);
});

test('OS-F5 phone expanded groups scroll inside the bar and keep the footer reachable',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(()=>{
  const pins=Array.from({length:20},(_,n)=>({id:'scroll-fixture-'+n,group:'Lemma',title:'Pinned scroll fixture '+n,
   score:.7,remember:true,action:{type:'navigate',to:'/settings?section=privacy'}}));
  localStorage.setItem('lemma.v7.search-history:v2:["demo","default"]',JSON.stringify({recents:[],pins,openCounts:{}}));
 });
 await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,universalSearch#/');
 await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
 await page.keyboard.press('Control+k');
 const bar=page.getByRole('dialog',{name:'Lemma bar'}),pane=bar.locator('.lemma-bar-results');
 await bar.getByRole('button',{name:'Show all 20',exact:true}).click();
 await expect(bar.getByRole('option')).toHaveCount(20);
 const geometry=await pane.evaluate(node=>({height:node.clientHeight,content:node.scrollHeight}));
 expect(geometry.height).toBeGreaterThan(0);
 expect(geometry.height).toBeLessThan(844);
 expect(geometry.content).toBeGreaterThan(geometry.height);
 await expect(bar.locator('.lemma-bar-footer')).toBeInViewport();
 await pane.hover();
 await page.mouse.wheel(0,3000);
 await expect.poll(()=>pane.evaluate(node=>node.scrollTop)).toBeGreaterThan(0);
 await expect(bar.getByRole('option').last()).toBeInViewport();
 await expect(bar.locator('.lemma-bar-footer')).toBeInViewport();
});

test('OS-F5 Spend search uses Money answers and command Undo is outside the closed modal',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,money,universalSearch#/money/spend');
 await page.locator('main [data-money-search]').click();
 const bar=page.getByRole('dialog',{name:'Lemma bar'}),field=bar.getByRole('combobox',{name:'Search'});
 await expect(bar.getByRole('button',{name:'Money',exact:true})).toHaveAttribute('aria-pressed','true');
 await field.fill('current balance');
 await expect(bar.getByRole('option',{name:/Money answer/}).first()).toBeVisible();
 await bar.getByRole('button',{name:'All',exact:true}).click();
 await field.fill('/task Greenhouse filter');
 await field.press('Enter');
 await expect(bar).toBeHidden();
 await page.getByRole('button',{name:'Undo',exact:true}).click();
 await expect(page.getByText('Undone',{exact:true})).toBeVisible();
});

test('a mixed saved-link result opens its collection directly and Back restores the result', async ({page}) => {
  const {payload} = await prepareLiveTutor(page);
  const id = 'eeeeeeee-0000-4000-8000-000000000024';
  const destination = '/life/web?collection=' + id;
  const query = 'vendor reference';
  const collection = {id, title: 'Botanical references', rows: [{position: 1, title: 'Two nursery links',
    url: null, note: '', reference_id: 'fixture', read_at: null, prepared_at: null}], version: 1};
  const result: SearchDocument = {kind: 'collection_row', ref_id: 'fixture:24:1', title: 'Two nursery links',
    snippet: 'Saved references', url: destination, host: null, updated_at: '2026-12-09T12:00:00Z', score: .9};
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const resource = url.pathname.split('/rest/v1/')[1];
    if (resource === 'rpc/search_everything') return route.fulfill({json: [result]});
    if (resource === 'life_collections') {
      return route.fulfill({json: url.searchParams.get('id') === 'eq.' + id ? [collection] : []});
    }
    return route.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,v8Look,life,universalSearch,-money#/p/logic');
  await page.getByRole('button', {name: 'Search', exact: true}).first().click();
  const field = page.getByRole('combobox', {name: 'Search', exact: true});
  await field.fill(query);
  const hit = page.getByRole('option', {name: /Two nursery links/});
  await hit.click();
  await expect(page).toHaveURL(url => url.hash === '#' + destination);
  const detail = page.getByRole('region', {name: 'Web collection'});
  await expect(detail.getByRole('heading', {name: collection.title})).toBeVisible();
  await expect(detail.getByText('Two nursery links', {exact: true})).toBeVisible();
  await page.goBack();
  await expect(field).toHaveValue(query);
  await expect(hit).toHaveAttribute('aria-selected', 'true');
});
