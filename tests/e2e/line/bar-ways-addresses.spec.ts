import {expect,test,type Page} from '@playwright/test'

const app='/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch,reader,money,moneyInvest,moneySupplies,life,workflows,habitGoals,padLocal,examMode#'
type Destination={path:string;to:string|null;inside:boolean}

/** Walk the published rows themselves, including same-named subjects and their
 * distinct child paths. The test has no second inventory of app routes. */
async function destinations(page:Page){
  await page.goto(app+'/')
  await page.locator('.ln-frame button.ln-bar-field').click()
  const field=page.locator('.ln-frame .ln-bar textarea')
  await field.fill('/tutor/')
  await expect(page.locator('.ln-ways[data-way-ready]')).toBeVisible()
  await expect(page.locator('.ln-way-open[data-way="/tutor/linear-algebra"]')).toBeAttached()
  const rows=page.locator('.ln-way-open[data-way^="/"]')
  const pending=['/'],seen=new Map<string,Destination>()
  for(const prefix of pending){
    await field.fill(prefix)
    await expect.poll(async()=>rows.evaluateAll((buttons,part)=>buttons.length>0&&buttons.every(button=>{
      const path=button.getAttribute('data-way')!
      return path.startsWith(part)&&!path.slice(part.length).includes('/')
    }),prefix),{message:'Immediate children of '+prefix}).toBe(true)
    const entries=await rows.evaluateAll(buttons=>buttons.map(button=>({
      path:button.getAttribute('data-way')!,to:button.getAttribute('data-way-to'),
      inside:!!button.parentElement?.querySelector('.ln-way-into'),
    })))
    for(const entry of entries){
      expect(seen.has(entry.path),entry.path).toBe(false)
      seen.set(entry.path,entry)
      if(entry.inside)pending.push(entry.path+'/')
    }
  }
  expect([...seen.values()].filter(entry=>!entry.path.slice(1).includes('/')).map(entry=>entry.path))
    .toEqual(['/today','/tutor','/life','/web','/settings'])
  expect(seen.get('/tutor/linear-algebra/cards')?.to).toMatch(/^\/p\/.+\?tab=cards$/)
  expect(seen.get('/settings/privacy')?.to).toBe('/settings?section=privacy')
  // A web browser without a native host lists only the internal Web landing page.
  for(const entry of seen.values())expect(entry.to,entry.path).toMatch(/^\/(?!\/)/)
  return [...new Set([...seen.values()].map(entry=>entry.to!))]
}

test('every internal slash destination for the demo opens a real page',async({page})=>{
  test.setTimeout(180_000)
  const addresses=await destinations(page)
  // The browser can lose one of the app's own files while a document loads, and
  // then keeps that failure for the whole document. Only such a load is opened
  // once more. A page that breaks with all its files there fails at once.
  const lost:string[]=[]
  page.on('requestfailed',request=>{
    if(new URL(request.url()).pathname.startsWith('/lemma/assets/'))lost.push(request.url())
  })
  const broken=page.locator('.v7-not-found, .lemma-route-error')
  const open=async(address:string)=>{
    // Start a new document so a previous page cannot satisfy the ready check
    // during a deferred router transition. Keep this same browser and account.
    await page.goto('about:blank')
    lost.length=0
    await page.goto(app+address,{waitUntil:'domcontentloaded'})
    await expect(page.locator('main:visible, [role="main"]:visible').first(),address).toBeVisible()
    // A whole document starts for each address, so a busy machine gets longer than one control would.
    await expect(page.locator('[data-route-fallback]:visible, [data-loading-surface]:visible'),address).toHaveCount(0,{timeout:20_000})
  }
  for(const address of addresses)await test.step(address,async()=>{
    await open(address)
    if(lost.length&&await broken.count())await open(address)
    await expect(broken,address).toHaveCount(0)
    await expect(page.getByRole('heading',{name:'Page not found',exact:true}),address).toHaveCount(0)
  })
})
