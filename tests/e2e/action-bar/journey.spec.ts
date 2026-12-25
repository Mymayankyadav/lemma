import {expect,test,type Locator,type Page} from '@playwright/test';

const flags=(on:boolean)=>'v7Shell,v6Shell,universalSearch,money,'+['actionBar','fileIntake','moneyWorkspace'].map(name=>(on?'':'-')+name).join(',');
const search=(page:Page)=>page.getByRole('combobox',{name:'Search'});
// UI.md 1.9 and section 3: wording of the captures that must not ship.
const demoCopy=/\bSAMPLE\b|Sample only|Fictional product|· demo\b|Simulate pickup|Show sample result|End demo run|Review sample|Saved in this demo session|Illustrative prices|Modify widget|Review Drive|\bI can prepare\b/;
async function open(page:Page,on:boolean,width=390,mode='day',to=''){
  await page.setViewportSize({width,height:width===390?844:820});
  await page.emulateMedia({colorScheme:mode==='day'?'light':'dark'});
  await page.addInitScript(theme=>localStorage.setItem('lemma.ui',JSON.stringify({mode:theme,family:'warm'})),mode);
  await page.goto('/lemma/?demo=1&flags='+flags(on)+'#/'+to);
  if(!to)await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
}
/** Milliseconds from the input event to the first drawn result that matches. */
const firstResult=(page:Page,text:string,result:string)=>search(page).evaluate((node,{text,result})=>new Promise<number>((done,fail)=>{
  const field=node as HTMLInputElement,set=(value:string)=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,value);
    field.dispatchEvent(new Event('input',{bubbles:true}));
  };
  set('');
  setTimeout(()=>{
    const start=performance.now();set(text);
    const look=()=>{
      if(field.closest('dialog')?.textContent?.includes(result))done(performance.now()-start);
      else if(performance.now()-start>5000)fail(Error('No '+result));
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  },200);
}),{text,result});

for(const on of [false,true]) for(const width of [390,1180]) for(const mode of ['day','night']) {
  test('the same three requests, '+(on?'action bar':'today’s Search')+' · '+width+' '+mode,async({page},info)=>{
    test.slow();
    const sent:string[]=[],record=(name:string,value:unknown)=>info.annotations.push({type:'journey',description:JSON.stringify({name,on,width,mode,value})});
    let taps=0;
    const tap=async(target:Locator)=>{taps++;await target.click();};
    const enter=async()=>{taps++;await search(page).press('Enter');};
    const openSearch=async()=>{await tap(page.getByRole('button',{name:'Search',exact:true}).first());await expect(search(page)).toBeFocused();};
    const clean=async()=>expect(await page.locator('body').innerText()).not.toMatch(demoCopy);
    await open(page,on,width,mode);
    await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
    page.on('request',request=>sent.push(request.url(),request.postData()??''));

    // 1. Go to the current checkpoint of one path.
    if(on){
      await openSearch();
      const times:number[]=[];
      for(let n=0;n<5;n++)times.push(await firstResult(page,'Topology','Open checkpoint'));
      record('first result: path',times);await clean();
      await tap(page.getByRole('button',{name:'Open checkpoint'}));
    }else{
      await tap(page.getByRole('link',{name:/^Topology/}).first());
      await tap(page.getByRole('link',{name:/^Topological spaces/}).first());
    }
    await expect(page).toHaveURL(/#\/p\/topology\/cp\//);record('taps: path',taps);
    await page.goBack();
    if(on){await expect(search(page)).toHaveValue('Topology');await search(page).press('Escape');}
    else await page.goBack();
    await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();

    // 2. Start 25 minutes on that checkpoint.
    taps=0;await openSearch();
    const request=on?'focus for 25 minutes on topology':'/timer 25 topology',times:number[]=[];
    for(let n=0;n<5;n++)times.push(await firstResult(page,request,'25-minute timer'));
    record('first result: timer',times);
    await search(page).fill(request);
    if(on){
      await tap(page.getByRole('button',{name:'Start & open'}));
      await expect(page.getByRole('region',{name:'Linked timer'})).toContainText(/\d\d:\d\d · Focus/);
    }else{
      await enter();await expect(page).toHaveURL(/#\/focus/);
      // Back restores the open Search first, so it is closed before the path can be reached.
      taps++;await page.goBack();await expect(search(page)).toHaveValue(request);
      taps++;await search(page).press('Escape');
      await tap(page.getByRole('link',{name:/^Topology/}).first());
      await tap(page.getByRole('link',{name:/^Topological spaces/}).first());
      await expect(page.getByRole('region',{name:'Linked timer'})).toHaveCount(0);
    }
    await expect(page).toHaveURL(/#\/p\/topology\/cp\//);record('taps: timer and checkpoint',taps);await clean();

    // 3. Keep one line.
    taps=0;await openSearch();
    const line='journey-line read section 2',note=(on?'note ':'/note ')+line,again:number[]=[];
    for(let n=0;n<5;n++)again.push(await firstResult(page,note,on?'Save note':'Capture a note'));
    record('first result: note',again);
    await search(page).fill(note);
    if(on){
      await tap(page.getByRole('button',{name:'Save note',exact:true}));
      await expect(page.getByRole('region',{name:/^Quick capture/})).toContainText('Saved in Quick capture');
    }else{await enter();await expect(page.getByText('Note captured')).toBeVisible();}
    record('taps: note',taps);await clean();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    for(const value of [...sent,page.url()])expect(value).not.toMatch(/journey-line|topology%20|25%20minutes/i);
  });
}

for(const on of [false,true]) test('every entry point opens the same Search and returns to it · '+(on?'action bar':'today’s Search'),async({page})=>{
  await open(page,on);
  const opener=page.getByRole('button',{name:'Search',exact:true}).first();
  await opener.click();await expect(search(page)).toBeFocused();
  await search(page).press('Escape');await expect(search(page)).toBeHidden();await expect(opener).toBeFocused();
  await page.keyboard.press('Control+k');await expect(search(page)).toBeFocused();
  // A scope typed as a prefix or chosen as a chip never offers a card for another scope.
  await search(page).fill('@web Topology');
  await expect(page.getByRole('region',{name:/^Best match/})).toHaveCount(0);
  await expect(page.getByRole('option')).not.toHaveCount(0);
  await search(page).press('Escape');
  // A direct link still opens its page, and Search opens above it.
  await page.goto('/lemma/?demo=1&flags='+flags(on)+'#/p/topology/cp/CP2');
  await expect(page.getByRole('heading',{name:'Topological spaces'}).first()).toBeVisible();
  await page.keyboard.press('Control+k');await search(page).fill('/settings');
  const settings=page.getByRole('option').first();await expect(settings).toContainText(/settings/i);
  await search(page).press('Enter');await expect(page).toHaveURL(/#\/settings/);
  await page.goBack();await expect(search(page)).toHaveValue('/settings');
  await search(page).press('Escape');await expect(page).toHaveURL(/#\/p\/topology\/cp\/CP2/);
});

test('one linked timer by keyboard alone, still in Now after a restart and without a connection',async({page,context},info)=>{
  await open(page,true);
  await page.keyboard.press('Control+k');await expect(search(page)).toBeFocused();await page.keyboard.type('focus for 25 minutes on topology');
  const start=page.getByRole('button',{name:'Start & open'});await expect(start).toBeVisible();
  await page.keyboard.press('Enter');await expect(page.getByRole('region',{name:'Linked timer'})).toHaveCount(0);
  let tabs=0;
  while(!await start.evaluate(node=>node===document.activeElement)&&tabs<20){tabs++;await page.keyboard.press('Tab');}
  info.annotations.push({type:'journey',description:JSON.stringify({name:'Tab presses to Start & open',on:true,width:390,mode:'day',value:tabs})});
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region',{name:'Linked timer'})).toBeVisible();
  // Restart with an unsaved line in the field: nothing typed is kept, the timer is.
  await page.keyboard.press('Control+k');await search(page).fill('note restart-line');
  await expect(page.getByRole('textbox',{name:'Note text'})).toHaveValue('restart-line');
  expect(await page.evaluate(()=>JSON.stringify([{...localStorage},{...sessionStorage},history.state]))).not.toContain('restart-line');
  await page.goto('/lemma/?demo=1&flags='+flags(true)+'#/');await page.reload();
  await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('region',{name:'Now'})).toContainText('Timer · ');
  await expect(search(page)).toHaveValue('');
  await context.setOffline(true);
  await search(page).fill('Topology');
  await page.getByRole('button',{name:'Open checkpoint'}).click();
  await expect(page).toHaveURL(/#\/p\/topology\/cp\//);
  await context.setOffline(false);
});

test('an input method commits its text before anything is searched or run',async({page})=>{
  await open(page,true);
  await page.keyboard.press('Control+k');await expect(search(page)).toBeFocused();
  const input=await page.context().newCDPSession(page);
  await input.send('Input.imeSetComposition',{text:'Topology',selectionStart:8,selectionEnd:8});
  await expect(search(page)).toHaveValue('Topology');
  await page.waitForTimeout(300);
  await expect(page.getByRole('region',{name:/^Best match/})).toHaveCount(0);
  await input.send('Input.insertText',{text:'Topology'});
  await expect(page.getByRole('region',{name:/^Best match/})).toBeVisible();
  await expect(search(page)).toBeFocused();await expect(page).toHaveURL(/#\/$/);
});
