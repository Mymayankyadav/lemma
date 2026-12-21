import {expect,test,type Page} from '@playwright/test';
import {moneyScreenFixture} from '../../fixtures/os-f6-money';
import {prepareLiveTutor,liveTutorFixtureResponse} from '../helpers/live-tutor';

test.use({serviceWorkers:'block'});
const image={name:'account12345678.png',mimeType:'image/png',buffer:Buffer.from('unreadable')};
async function start(page:Page,on=true) {
  await page.clock.install({time:new Date('2026-12-21T00:00:00Z')});
  const {payload}=await prepareLiveTutor(page,true,{id:'11111111-7777-4888-8666-888888888888'});
  const snapshot=moneyScreenFixture();
  snapshot.mode='live';
  snapshot.settings.blurAmounts=false;
  snapshot.accounts[0].balanceMinor=1211400;
  snapshot.accounts[0].asOf='2026-12-20T00:00:00Z';
  payload['rpc/money_snapshot']=snapshot;
  payload['rpc/changes_since']={changes:[],nextCursor:0,reset:false};
  const actions:string[]=[];
  await page.route('**/rest/v1/**',route=>{
    const request=route.request();
    const resource=new URL(request.url()).pathname.split('/rest/v1/')[1];
    if (resource==='rpc/money_image_review') {
      const {p_action:action,p_doc:doc}=request.postDataJSON();
      actions.push(action);
      const result=doc.type==='payment'
        ? {state:doc.status==='successful'?'created':'note',match:null}
        : {state:'difference',recordedMinor:1211400,differenceMinor:-6400,reviewId:'check'};
      return route.fulfill({json:action==='check'?{...result,proof:'f'.repeat(64)}:
        {...result,id:doc.id,type:doc.type,valueMinor:doc.valueMinor,version:1,kept:false,undone:action==='undo'}});
    }
    return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)});
  });
  await page.route('**/storage/v1/**',route=>{actions.push('image upload');return route.abort();});
  await page.goto('./?demo=0&theme='+(page.viewportSize()!.width>600?'graph-night':'graph')+
    '&flags=v7Shell,v6Shell,v8Look,money,moneyWorkspace,fileIntake,'+(on?'':'-')+'moneyEvidence#/money/receipt');
  await page.getByLabel('Receipt photo',{exact:false}).setInputFiles(image);
  return {actions,account:snapshot.accounts[0].id};
}

for (const [width,height] of [[390,844],[1180,820]]) {
  test('owner reviews before saving one payment · '+width,async ({page})=>{
    await page.setViewportSize({width,height});
    const {actions,account}=await start(page);
    await page.getByRole('button',{name:'Review a payment'}).click();
    const form=page.getByRole('group',{name:'Payment details'});
    await expect(page.getByText(/Lemma could not read/)).toBeVisible();
    await expect(page.getByText('account12345678.png')).toHaveCount(0);
    await form.getByLabel('Amount').fill('186');
    await form.getByLabel('From').selectOption(account);
    await form.getByLabel('Date and time').fill('2026-12-20T08:40');
    await form.getByLabel('Category').selectOption({index:1});
    await form.getByLabel('Currency').selectOption('INR');
    await form.getByLabel('Direction').selectOption('expense');
    await form.getByLabel('Status').selectOption('pending');
    await form.getByRole('button',{name:'Check for a match'}).click();
    await expect(form.getByRole('button',{name:'Save expense'})).toBeDisabled();
    await expect(form.getByRole('button',{name:'Keep as a note'})).toBeVisible();
    await form.getByLabel('Status').selectOption('successful');
    await form.getByRole('button',{name:'Check for a match'}).press('Enter');
    await expect(form.getByText('No matching entry found.')).toBeVisible();
    expect(actions).toEqual(['check','check']);
    await form.getByRole('button',{name:'Save expense'}).click();
    await expect(page.getByText('Expense saved')).toBeVisible();
    expect(actions).toEqual(['check','check','save']);
  });

  test('balance observation shows the sign and words · '+width,async ({page})=>{
    await page.setViewportSize({width,height});
    const {actions,account}=await start(page);
    await page.getByRole('button',{name:'Check a balance'}).click();
    await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
    const form=page.getByRole('group',{name:'Balance details'});
    await form.getByLabel('In screenshot').fill('12050');
    await form.getByLabel('Account').selectOption(account);
    await form.getByRole('button',{name:/Use recorded time/}).click();
    await form.getByLabel('Balance type').selectOption('ledger');
    await form.getByLabel('Currency').selectOption('INR');
    await form.getByRole('button',{name:'Compare balances'}).click();
    await expect(form.getByText('₹64 lower than recorded')).toBeVisible();
    await expect(form.getByText('−₹64',{exact:true})).toBeVisible();
    await form.getByRole('button',{name:'Save observation'}).click();
    await expect(page.getByText('Saved to To check')).toBeVisible();
    await page.getByRole('button',{name:'Undo',exact:true}).click();
    await expect(page.getByText('Undone')).toBeVisible();
    expect(actions).toEqual(['check','save','undo']);
  });
}

test('off keeps the receipt editor and does not call review',async({page})=>{
  const {actions}=await start(page,false);
  await expect(page.getByLabel('Merchant',{exact:false})).toBeVisible();
  await expect(page.getByRole('button',{name:'Review a payment'})).toHaveCount(0);
  expect(actions).toEqual([]);
});
