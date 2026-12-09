import {expect,test} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {MotionAudit,fixAuditDate} from './helpers/motion-audit';
import {NOW} from './v7-scenes';
// The audit records the full Capture drawer, so it keeps the + tap on that drawer instead of N302's Beta + menu.
// The search clip records the legacy sheet's separate Escape-to-clear and Escape-to-dismiss transitions.
const locationFor=(route:string,mode:string)=>'/lemma/?demo=1&flags=v7Shell,v6Shell,-captureMenu,-v8Look,-universalSearch&mode='+mode+'#'+route;
const sizes=[{width:390,height:844},{width:1440,height:900},{width:768,height:1024},{width:1024,height:768}];
for(const viewport of sizes)test.describe(viewport.width+'px input',()=>{
  test.use({hasTouch:viewport.width<1100});
  test.beforeEach(async({page})=>{await setBetaTesting(page);});
  for(const mode of ['day','night']){
    const modes=['full',...(viewport.width===390||viewport.width===1440?['system','setting']:[])];
    for(const motion of modes){
      test('motion audit '+viewport.width+'x'+viewport.height+' '+mode+' '+motion,async({page},info)=>{
        test.setTimeout(90_000);
        await page.setViewportSize(viewport);await fixAuditDate(page,NOW);
        await page.emulateMedia({colorScheme:mode==='day'?'light':'dark',reducedMotion:motion==='system'?'reduce':'no-preference'});
        if(motion==='setting')await page.addInitScript(()=>localStorage.setItem('lemma.v7.reduce-effects','1'));
        const act=(locator:import('@playwright/test').Locator)=>viewport.width<1100?locator.tap():locator.click();
        const audit=new MotionAudit(page,info);
        await audit.start();
        const start=page.getByRole('region',{name:'Review counts'}).getByRole('button',{name:/^Start manageable round, \d+ cards?$/});
        const search=page.getByRole('button',{name:'Search',exact:true}).filter({visible:true}).first();
        try{
          const chapter=(id:string)=>(viewport.width===390?'M':viewport.width===1440?'D':'T')+id;
          await audit.step(chapter('00'),'Cold open Today',()=>page.goto(locationFor('/',mode)),()=>expect(search).toBeVisible());
          await audit.step(chapter('02'),'Open Search',()=>act(search),()=>expect(page.getByRole('combobox',{name:'Search'})).toBeFocused());
          const field=page.getByRole('combobox',{name:'Search'});
          await audit.step(chapter('02'),'Clear a search query',async()=>{await field.fill('compact');await field.press('Escape');},async()=>{
            await expect(field).toBeFocused();await expect(field).toHaveValue('');
          });
          await audit.step(chapter('02'),'Dismiss Search',()=>field.press('Escape'),async()=>{
            await expect(field).toHaveCount(0);await expect(search).toBeFocused();
          });
          const capture=page.getByRole('button',{name:'Capture',exact:true}).filter({visible:true}).first();
          const text=page.getByRole('textbox',{name:'What do you want to add?'});
          await audit.step(chapter('05'),'Open Capture',()=>act(capture),()=>expect(text).toBeFocused());
          await text.fill('Work through exercise tomorrow');
          await page.getByRole('radio',{name:'Task',exact:true}).click();
          const modal=page.locator('dialog[open]');
          await modal.evaluate(el=>el.setAttribute('data-audit-capture',''));
          const handoff=await audit.step(chapter('05'),'Open the task details',()=>page.getByRole('button',{name:'Add details'}).click(),async()=>{
            await expect(modal).toHaveCount(1);await expect(modal).toHaveAttribute('data-audit-capture','');
            await expect(modal.getByRole('button',{name:'Back',exact:true})).toBeVisible();
          });
          if(motion==='full'&&handoff.frames&&handoff.frames.length>1){
            const base=handoff.frames[0].corner;
            expect(Math.max(...handoff.frames.map(frame=>frame.corner))-base).toBeLessThanOrEqual(255*.03);
          }
          await audit.step(chapter('05'),'Return to the draft',()=>page.keyboard.press('Escape'),()=>expect(text).toHaveValue('Work through exercise tomorrow'));
          await page.keyboard.press('Escape');await page.getByRole('button',{name:'Discard changes',exact:true}).click();
          await expect(modal).toHaveCount(0);
          await audit.step(chapter('04'),'Navigate to Study',()=>page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Study',exact:true}).click(),
            ()=>expect(start).toBeVisible());
          const study=page.getByRole('navigation',{name:'Study sections'});
          await audit.step(chapter('04'),'Navigate to Paths',()=>study.getByRole('link',{name:'Paths',exact:true}).click(),
            ()=>expect(page.getByRole('heading',{name:'Paths',exact:true,level:1})).toBeVisible());
          await audit.step(chapter('08'),'Navigate to Review',()=>study.getByRole('link',{name:'Review',exact:true}).click(),
            ()=>expect(start).toBeVisible());
          await audit.step(chapter('18'),'Start a review round',()=>act(start),()=>expect(page.getByRole('button',{name:'Show answer'})).toBeVisible());
          await audit.step(chapter('18'),'Reveal the answer',()=>page.getByRole('button',{name:'Show answer'}).click(),
            ()=>expect(page.locator('.v7-review-back')).toBeVisible());
        } finally {await audit.finish();}
      });
    }
  }
});

for(const beta of [false,true])test('sheet ownership releases at the start of its capped visual exit (Beta '+(beta?'on':'off')+')',async({page})=>{
  await setBetaTesting(page,beta);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto(locationFor('/review','night'));
  const opener=page.getByRole('button',{name:'Customise this round'});
  await opener.click();
  const sheet=page.getByRole('dialog',{name:'Customise this round'});
  await expect(sheet).toBeVisible();
  // Observe in the click turn so the check catches the moment the exit begins.
  const exit=await sheet.evaluate(el=>new Promise<{duration:number|null;locked:boolean;retained:boolean;shield:boolean}>(resolve=>{
    const observer=new MutationObserver(()=>{
      if(el.hasAttribute('open'))return;
      observer.disconnect();
      const panel=document.querySelector<HTMLElement>('[data-layer-exit] .v7-exiting-panel');
      const animation=panel?.getAnimations().find(a=>(a as CSSAnimation).animationName==='v7-panel-out');
      const duration=animation?.effect?.getTiming().duration;
      resolve({duration:typeof duration==='number'?duration:null,locked:document.body.style.overflow==='hidden',retained:!!panel,
        shield:!!document.elementFromPoint(innerWidth/2,innerHeight-2)?.closest('[data-layer-exit]')});
    });
    observer.observe(document.body,{subtree:true,childList:true,attributes:true});
    el.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
  }));
  expect(exit).toMatchObject({locked:false,retained:beta,shield:beta});
  await expect(sheet).toHaveCount(0);
  if(beta)expect(exit.duration).toBeCloseTo(220,5);
  else expect(exit.duration).toBeNull();
  await expect(opener).toBeFocused();await expect(page.locator('[data-layer-exit]')).toHaveCount(0);
});

test.describe('phone modal handoffs',()=>{
  test.use({viewport:{width:390,height:844},hasTouch:true,reducedMotion:'no-preference'});
  test.beforeEach(async({page})=>{await setBetaTesting(page);});
  for(const theme of ['day','night']){
    test('menu to editor keeps the scrim in '+theme,async({page},info)=>{
      test.setTimeout(60_000);
      const audit=new MotionAudit(page,info);await audit.start();
      await fixAuditDate(page,new Date('2026-11-09T18:00:00Z'));
      try{
        for(const scene of [
          {chapter:'M14',route:'/insights',button:'Progress actions',action:'Progress details',editor:'Progress details'},
          {chapter:'M10',route:'/p/real-analysis',button:'More path actions',action:'Prepare for an exam…',editor:'Prepare for an exam'},
          {chapter:'M24',route:'/log',button:/^Actions for /,action:'Edit',editor:'Edit entry'},
        ]){
          await page.goto(locationFor(scene.route,theme).replace('v7Shell,v6Shell','v7Shell,v6Shell,examMode'));
          if(scene.route==='/log'){
            await page.getByRole('button',{name:'Add time',exact:true}).tap();
            const add=page.getByRole('dialog',{name:'Add time'});
            await add.getByRole('textbox',{name:'What you studied'}).fill('Reading');
            await add.getByRole('button',{name:'Add time',exact:true}).tap();
            await expect(add).toHaveCount(0);
          }
          await page.getByRole('button',{name:scene.button}).first().tap();
          const item=page.getByRole('menuitem',{name:scene.action,exact:true});
          await expect(item).toBeVisible();
          await audit.settled();
          const change=await audit.step(scene.chapter,scene.action,()=>item.tap(),
            ()=>expect(page.getByRole('dialog',{name:scene.editor,exact:true})).toBeVisible());
          if(page.context().browser()?.browserType().name()==='chromium')expect(change.frames?.length).toBeGreaterThan(1);
          if(change.frames?.length){
            const base=change.frames[0].corner;
            expect(Math.max(...change.frames.map(frame=>frame.corner))-base).toBeLessThanOrEqual(255*.03);
          }
          await expect(page.locator('dialog[open]')).toHaveCount(1);
          await page.keyboard.press('Escape');await expect(page.locator('dialog[open]')).toHaveCount(0);
        }
      }finally{await audit.finish();}
    });
  }
});
