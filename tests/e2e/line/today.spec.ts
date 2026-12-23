import {expect, test, type Page} from '@playwright/test';

const root = '/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook#/';
async function openToday(page: Page, search = '') {
  await page.setViewportSize({width:390,height:844});
  await page.goto(root + search);
  await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
}

test('the drawing and the heading use the same count and Settings stays in the date line', async ({page}) => {
  await openToday(page);
  const count = page.locator('.ln-day-count');
  await expect(count).toBeVisible();
  const label = await count.innerText();
  await expect(page.locator('.ln-day-art')).toHaveAccessibleName(label + '. See them as a list');
  await expect(page.getByRole('heading',{level:1})).toHaveCount(1);
  await page.getByRole('button',{name:/^Settings/}).click();
  await expect(page).toHaveURL(/#\/settings/);
});

test('a quick-focus address is consumed once and opens a draft without starting a timer', async ({page}) => {
  await openToday(page,'?quick=1');
  await expect(page).not.toHaveURL(/quick=1/);
  await expect(page.locator('.ln-bar textarea')).toHaveValue('25 min');
  await expect(page.locator('.ln-day-art')).toBeVisible();
});

test('a focus address keeps opening the running focus page', async ({page}) => {
  await page.goto(root + '?focus=open');
  await expect(page).toHaveURL(/#\/focus/);
});

test('the visible owner day remains usable when connectivity goes away', async ({page,context}) => {
  await openToday(page);
  await expect(page.locator('.ln-day-count')).toBeVisible();
  const before = await page.locator('.ln-day-count').innerText();
  await context.setOffline(true);
  try {
    await expect(page.locator('.ln-day-count')).toHaveText(before);
    await expect(page.locator('.ln-day-settings button')).toBeEnabled();
    await expect(page.locator('.ln-frame .ln-bar')).toHaveCount(1);
  } finally { await context.setOffline(false); }
});

test('the whole-day list opens the same owner date by the hour',async({page})=>{
  await openToday(page);
  await page.locator('.ln-day-count').click();
  await expect(page).toHaveURL(/#\/\?view=list/);
  await expect(page.getByRole('heading',{name:'All of today'})).toBeVisible();
  const calendar=page.getByRole('link',{name:'See it by the hour'});
  const target=await calendar.getAttribute('href');
  expect(target).toMatch(/\/calendar\?view=day&date=\d{4}-\d\d-\d\d/);
  await calendar.click();
  await expect(page).toHaveURL(new RegExp('#/calendar\\?view=day&date='+target!.split('date=')[1]));
});

test('places keep spoken names and due counts when large text switches to signs',async({page})=>{
  await openToday(page);
  const places=page.getByRole('navigation',{name:'Places'});
  const links=places.getByRole('link');
  await expect(links).toHaveCount(4);
  const names=await links.evaluateAll(rows=>rows.map(link=>link.getAttribute('aria-label')));
  expect(names.map(name=>name?.split(',')[0])).toEqual(['Today','Tutor','Life','Web']);
  for(const scale of [100,200]){
    await page.evaluate(size=>{document.documentElement.style.fontSize=size+'%';},scale);
    await expect(places.locator('.ln-place-words').first()).toBeVisible({visible:scale===100});
    for(let i=0;i<4;i++)await expect(links.nth(i)).toHaveAccessibleName(names[i]!);
  }
});

test('opening one task keeps the exact whole-day list position on Back',async({page})=>{
  await page.addInitScript(()=>{
    const now=new Date().toISOString(),date=now.slice(0,10);
    const tasks=Array.from({length:35},(_,position)=>({
      id:'today-item-'+position,title:'Read chapter '+(position+1),position,
      createdAt:now,updatedAt:now,completedAt:null,status:'backlog',version:1,
      priority:'normal',body:'',estimateMinutes:25,due:{kind:'date',date},
      subjectId:null,projectId:null,checkpointId:null,
    }));
    sessionStorage.setItem('lemma.v6.demo.tasks.v1',JSON.stringify({schema:1,tasks}));
  });
  await openToday(page);
  await page.locator('.ln-day-count').click();
  const item=page.getByRole('button',{name:/^Read chapter 23\b/});
  await item.evaluate(element=>element.scrollIntoView({block:'center',behavior:'instant'}));
  const y=await page.evaluate(()=>window.scrollY);
  expect(y).toBeGreaterThan(200);
  await item.click();
  await expect(page.getByRole('heading',{name:'Read chapter 23'})).toBeVisible();
  await page.getByRole('button',{name:'Back',exact:true}).click();
  await expect(page.getByRole('heading',{name:'All of today'})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(y);
});
