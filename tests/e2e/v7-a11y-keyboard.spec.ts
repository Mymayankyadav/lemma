import {expect,test,type Locator,type Page} from '@playwright/test';
import {selectScenes} from '../../scripts/ui-audit/selection.mjs';
import {openScene} from '../../scripts/ui-audit/scene.mjs';
import {scanAccessibility} from '../../scripts/ui-audit/accessibility.mjs';

test.use({viewport:{width:1180,height:788},reducedMotion:'reduce'});

async function open(page:Page,baseURL:string,sceneId:string){
 const url=new URL(baseURL);
 url.searchParams.set('flags','v7Shell,v7Paper,v7Week');
 await openScene(page,selectScenes([sceneId])[0],undefined,undefined,{baseURL:url.href});
}

async function checkGroup(page:Page, group:Locator, role:'radio'|'tab'='radio'){
 const members=group.getByRole(role);
 await expect(members.nth(1)).toBeVisible();
 const total=await members.count();
 const tabStops=()=>members.evaluateAll(nodes=>nodes.map((node,index)=>({
  index,tabIndex:(node as HTMLElement).tabIndex,
 })).filter(node=>node.tabIndex===0).map(node=>node.index));
 const selected=role==='tab'?'aria-selected':'aria-checked';
 const [start]=await tabStops();
 expect(await tabStops()).toEqual([start]);
 const checked=await members.evaluateAll((nodes,attr)=>nodes.findIndex(node=>
  node.matches(':checked')||node.getAttribute(attr)==='true'),selected);
 expect(start).toBe(Math.max(0,checked));
 await members.nth(start).focus();
 await page.keyboard.press('Tab');
 await expect.poll(()=>members.evaluateAll(nodes=>nodes.includes(document.activeElement!))).toBe(false);
 await page.keyboard.press('Shift+Tab');
 await expect(members.nth(start)).toBeFocused();
 async function press(key:string,next:number){
  await page.keyboard.press(key);
  const member=members.nth(next);
  await expect(member).toBeFocused();
  if(role==='radio')await expect(member).toBeChecked();
  else await expect(member).toHaveAttribute('aria-selected','true');
  await expect.poll(tabStops).toEqual([next]);
  await expect(group).not.toHaveAttribute('aria-disabled','true');
 }
 await press('Home',0);
 await press('ArrowLeft',total-1);
 await press('ArrowRight',0);
 await press('ArrowDown',1);
 await press('ArrowUp',0);
 await press('End',total-1);
}

const cases=[
 ['paths','Path status'],
 ['settings-appearance','Theme'],
 ['settings-appearance','Paper by day'],
 ['settings-appearance','Sky by night'],
 ['settings-tutor','Teaching style'],
 ['review-run-target-path','How sure?'],
 ['today-quick-direct','Session style'],
 ['today-quick-direct','Path'],
 ['path-plan','Path sections','tab'],
 ['inbox-cards','Proposal types','tab'],
 ['pad-math-keyboard','Math key groups','tab'],
 ['calendar-day','Calendar view'],
 ['calendar-block-sheet','Calendar block type'],
 ['progress-overview','Range'],
] as const;

for(const [scene,name,role] of cases){
 test(`${scene} · ${name} has one Tab stop and selects by keyboard`,async({page,baseURL})=>{
  await open(page,baseURL!,scene);
  await checkGroup(page,page.getByRole(role==='tab'?'tablist':'radiogroup',{name,exact:true}),role);
 });
}

test('Pad mobile path picker selects by keyboard and activates after Enter',async({page,baseURL})=>{
 await page.setViewportSize({width:390,height:844});
 await open(page,baseURL!,'pad-path-picker');
 const group=page.getByRole('dialog',{name:'Path'}).getByRole('radiogroup',{name:'Path'});
 await checkGroup(page,group);
 await expect(page).toHaveURL(/#\/pad$/);
 await page.keyboard.press('Enter');
 await expect(page).toHaveURL(/#\/pad\?path=topology$/);
 await expect(group).toBeHidden();
});

test('Review confidence accepts Space without revealing the answer',async({page,baseURL})=>{
 await open(page,baseURL!,'review-run-target-path');
 const sure=page.getByRole('radiogroup',{name:'How sure?'}).getByRole('radio',{name:'Sure',exact:true});
 await sure.press('Space');
 await expect(sure).toBeChecked();
 await expect(page.getByRole('button',{name:'Show answer'})).toBeVisible();
});

for(const scene of ['task-editor-due','task-editor-path'])test(`${scene} has a keyboard-reachable scrolling chooser`,async({page,baseURL})=>{
 await open(page,baseURL!,scene);
 const chooser=page.locator('.v7-popover').filter({visible:true});
 await expect(chooser).toBeVisible();
 const rows=chooser.getByRole('option');
 const stops=()=>rows.evaluateAll(nodes=>nodes.filter(node=>(node as HTMLElement).tabIndex===0).length);
 expect(await stops()).toBe(1);
 const start=await rows.evaluateAll(nodes=>nodes.findIndex(node=>node===document.activeElement));
 expect(start).toBeGreaterThanOrEqual(0);
 await page.keyboard.press('ArrowDown');
 await expect(rows.nth((start+1)%await rows.count())).toBeFocused();
 expect(await stops()).toBe(1);
 expect(await scanAccessibility(page,['scrollable-region-focusable'])).toEqual([]);
});

test('Search options are owned by labelled groups and empty actions are outside the listbox',async({page,baseURL})=>{
 await open(page,baseURL!,'search-sheet');
 const search=page.getByRole('dialog',{name:'Search'}), field=search.getByRole('combobox',{name:'Search'});
 const listbox=search.getByRole('listbox',{name:'Results'});
 await expect(listbox.getByRole('group',{name:'Actions'}).getByRole('option').first()).toBeVisible();
 await expect(field).toHaveAttribute('aria-controls',await listbox.getAttribute('id')??'');
 await field.press('ArrowDown');
 await expect(field).toBeFocused();
 const active=listbox.getByRole('option',{selected:true});
 await expect(active).toHaveCount(1);
 await expect(field).toHaveAttribute('aria-activedescendant',await active.getAttribute('id')??'');
 await field.fill('zzzzunknown');
 await expect(field).toHaveAttribute('aria-expanded','false');
 await expect(field).not.toHaveAttribute('aria-activedescendant',/.+/);
 await expect(listbox).toHaveCount(0);
 await expect(search.getByRole('button',{name:'Add task “zzzzunknown”'})).toBeVisible();
 await expect(search.getByRole('status')).toHaveText(/Nothing matches/);
});

test('An overflowing formula can scroll from the keyboard without a Tab stop inside the card link',async({page,baseURL})=>{
 await page.setViewportSize({width:390,height:844});
 const url=new URL(baseURL!);
 url.searchParams.set('demo','stress');
 url.searchParams.set('flags','v7Shell');
 url.hash='/cards/6';
 await page.goto(url.href);
 const formula=page.getByRole('group',{name:'Scrollable maths'}).first();
 await expect(formula).toHaveAttribute('tabindex','0');
 await formula.focus();
 await page.keyboard.press('ArrowRight');
 await expect.poll(()=>formula.evaluate(element=>element.scrollLeft)).toBeGreaterThan(0);
 url.hash='/cards';
 await page.goto(url.href);
 await page.getByRole('searchbox',{name:'Search cards'}).fill('longexpression');
 const card=page.locator('a[href="#/cards/6"]');
 await expect(card.locator('.katex').first()).toBeVisible();
 await expect(card.locator('[tabindex="0"]')).toHaveCount(0);
});
