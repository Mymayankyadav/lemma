import {setBetaTesting} from './helpers/beta';
import {fixAuditDate} from './helpers/motion-audit';
import {expect,test,type Page,type TestInfo} from '@playwright/test';
import {NOW} from './v7-scenes';

const route=(path:string,flags='')=>'/lemma/?demo=1&flags=v7Shell,v6Shell,-v8Look,'+flags+'#'+path;
const throttled=process.env.LEMMA_SIGNATURE_PERF==='1';
type Mark={name:string;tag:string};
type SignatureRun={old:Mark[];next:Mark[];frames:number[];progress:number[];duration:number;cls:number;finished:boolean;failure?:string};
type FadeRun={name:string;duration:number;keys:string[];progress:number[]};

test.beforeEach(async({page})=>{
 await setBetaTesting(page);
 // Pin the demo date and keep native frame callbacks for motion measurements.
 await fixAuditDate(page,NOW);
});

const transitions=[
 {
  name:'Paths card to Path header',mark:'path',before:async(page:Page)=>{
   await page.setViewportSize({width:1180,height:788});
   await page.goto(route('/projects','v7Room'));
   await expect(page.getByRole('link',{name:'Linear Algebra',exact:true})).toBeVisible();
  },
  act:(page:Page)=>page.getByRole('link',{name:'Linear Algebra',exact:true}).click(),
  next:(page:Page)=>page.getByRole('heading',{name:'Linear Algebra',exact:true}),
  tags:['LI','HEADER'],
 },
 {
  name:'Today hero to Focus timer',mark:'focus',before:async(page:Page)=>{
   await page.goto(route('/?quick=1'));
   const sheet=page.getByRole('dialog',{name:'Start a focus session'});
   await sheet.getByRole('button',{name:'Start focus',exact:true}).click();
   await expect(page.getByTestId('focus-clock')).toBeVisible();
   await page.getByRole('link',{name:'Minimise',exact:true}).click();
   await expect(page.getByRole('link',{name:'Return to focus',exact:true})).toBeVisible();
   await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-v7-route-signature')&&
    !document.querySelector('main.v7-today')?.getAnimations().some(animation=>animation.playState==='running'));
  },
  act:(page:Page)=>page.getByRole('link',{name:'Return to focus',exact:true}).click(),
  next:(page:Page)=>page.getByTestId('focus-clock'),
  tags:['SECTION','SECTION'],
 },
 {
  name:'Card face to Review card',mark:'review',before:async(page:Page)=>{
   await page.goto(route('/cards/1'));
   await expect(page.getByRole('button',{name:'Review now',exact:true})).toBeVisible();
  },
  act:(page:Page)=>page.getByRole('button',{name:'Review now',exact:true}).click(),
  next:(page:Page)=>page.getByRole('article',{name:'Review card',exact:true}),
  tags:['ARTICLE','ARTICLE'],
 },
] as const;

async function recordNative(page:Page,mark:string){
 const connection=await page.context().newCDPSession(page);
 if(throttled)await connection.send('Emulation.setCPUThrottlingRate',{rate:4});
 await page.evaluate(mark=>{
  const native=document.startViewTransition.bind(document);
  const measured:SignatureRun={old:[],next:[],frames:[],progress:[],duration:0,cls:0,finished:false};
  Object.assign(window,{lemmaSignature:measured});
  const read=()=>[...document.querySelectorAll<HTMLElement>('[data-v7-signature]')].map(node=>({
   name:getComputedStyle(node).viewTransitionName,tag:node.tagName,
  }));
  const observer=new PerformanceObserver(list=>{
   for(const entry of list.getEntries() as (PerformanceEntry&{hadRecentInput:boolean;value:number})[]){
    if(!entry.hadRecentInput)measured.cls+=entry.value;
   }
  });
  document.startViewTransition=(update)=>{
   observer.observe({type:'layout-shift'});
   measured.old=read();
   const callback=typeof update==='function'?update:update?.update;
   const transition=native(async()=>{await callback?.();measured.next=read();});
   void transition.ready.then(()=>{
    const currentEffect=()=>document.getAnimations().map(animation=>animation.effect).find(effect=>
     effect instanceof KeyframeEffect&&effect.pseudoElement==='::view-transition-group(lemma-'+mark+')');
    const effect=currentEffect();
    if(effect)measured.duration=Number(effect.getComputedTiming().duration);
    measured.frames.push(performance.now());
    const frame=()=>{
     if(measured.finished)return;
     measured.frames.push(performance.now());
     const progress=currentEffect()?.getComputedTiming().progress;
     if(typeof progress==='number')measured.progress.push(progress);
     requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
   }).catch(error=>{measured.failure=String(error);});
   void transition.finished.finally(()=>{measured.finished=true;observer.disconnect();});
   return transition;
  };
 },mark);
 return connection;
}

async function recordFade(page:Page){
 await page.evaluate(()=>{
  const faders:FadeRun[]=[];
  Object.assign(window,{lemmaFades:faders,lemmaNativeCalls:0});
  const native=document.startViewTransition?.bind(document);
  if(native)document.startViewTransition=(update)=>{
   const state=window as unknown as {lemmaNativeCalls:number};
   state.lemmaNativeCalls+=1;
   return native(update);
  };
  document.addEventListener('animationstart',event=>{
   const node=event.target;
   if(!(node instanceof HTMLElement)||!node.matches('.v7-shell > main,.v7-library-split,[data-v7-panel-motion]'))return;
   const motion=node.getAnimations().find(animation=>animation instanceof CSSAnimation&&animation.animationName===event.animationName);
   const effect=motion?.effect;
   if(!(effect instanceof KeyframeEffect))return;
   const sample={name:event.animationName,duration:Number(effect.getComputedTiming().duration),
    keys:[...new Set(effect.getKeyframes().flatMap(frame=>Object.keys(frame)))],progress:[] as number[]};
   faders.push(sample);
   const frame=()=>{
    const progress=effect.getComputedTiming().progress;
    if(progress!==null)sample.progress.push(progress);
    if(motion?.playState==='running')requestAnimationFrame(frame);
   };
   frame();
  });
 });
}

async function attachMotion(info:TestInfo,name:string,data:unknown){
 await info.attach(name,{body:JSON.stringify(data),contentType:'application/json'});
}

for(const transition of transitions){
 test('Native signature · '+transition.name,async({page},info)=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await transition.before(page);
  await page.evaluate(()=>document.fonts.ready);
  const connection=await recordNative(page,transition.mark);
  try{
   await transition.act(page);
   await expect.poll(()=>page.evaluate(()=>Boolean((window as unknown as {lemmaSignature:SignatureRun}).lemmaSignature?.finished))).toBe(true);
   await expect(transition.next(page)).toBeVisible();
   const result=await page.evaluate(()=>(window as unknown as {lemmaSignature:SignatureRun}).lemmaSignature);
   await attachMotion(info,transition.mark,result);
   const name='lemma-'+transition.mark;
   expect(result.failure).toBeUndefined();
   expect(result.old).toEqual([{name,tag:transition.tags[0]}]);
   expect(result.next).toEqual([{name,tag:transition.tags[1]}]);
   expect(result.duration).toBe(240);
   expect(result.progress.filter(value=>value>0&&value<1).length).toBeGreaterThan(1);
   if(throttled)expect(Math.max(0,...result.frames.slice(1).map((at,index)=>at-result.frames[index]))).toBeLessThanOrEqual(50);
   expect(result.cls).toBe(0);
  }finally{await connection.detach();}
 });
 test('Reduced signature · '+transition.name,async({page},info)=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await transition.before(page);
  await recordFade(page);
  await transition.act(page);
  await expect(transition.next(page)).toBeVisible();
  const fades=()=>page.evaluate(()=>(window as unknown as {lemmaFades:FadeRun[]}).lemmaFades);
  await expect.poll(async()=>(await fades()).some(fade=>fade.progress.some(value=>value>0&&value<1))).toBe(true);
  const [result,native]=await Promise.all([fades(),page.evaluate(()=>(window as unknown as {lemmaNativeCalls:number}).lemmaNativeCalls)]);
  await attachMotion(info,transition.mark+'-reduced',result);
  expect(native).toBe(0);
  expect(result.every(fade=>fade.name.startsWith('v7-route-fade')&&fade.duration===120&&fade.keys.includes('opacity')&&!fade.keys.some(key=>['translate','transform','scale','insetInlineStart'].includes(key)))).toBe(true);
 });
}

test('Path uses shared-axis CSS when View Transitions are unavailable',async({page})=>{
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.addInitScript(()=>Object.defineProperty(document,'startViewTransition',{value:undefined}));
 await page.goto(route('/projects'));
 await page.getByRole('link',{name:'Real Analysis',exact:true}).hover();
 await recordFade(page);
 await page.getByRole('link',{name:'Real Analysis',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Real Analysis',exact:true})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {lemmaFades:FadeRun[]}).lemmaFades
  .some(fade=>fade.name.startsWith('v7-route-fade')&&fade.progress.some(value=>value>0&&value<1)))).toBe(true);
});

test('Path tabs and Progress ranges have visible intermediate frames in Beta',async({page})=>{
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.goto(route('/p/real-analysis',''));
 await expect(page.locator('html')).toHaveAttribute('data-v7-beta','');
 const indicator=page.locator('.v7-path-tabs .v7-selection-indicator');
 await expect(indicator).toHaveAttribute('data-ready','');
 const from=await indicator.evaluate(node=>getComputedStyle(node).translate);
 await recordFade(page);
 await page.getByRole('tab',{name:/^Sessions \d+$/}).click();
 await expect(page.getByRole('tabpanel',{name:'Sessions'})).toBeVisible();
 const fades=()=>page.evaluate(()=>(window as unknown as {lemmaFades:FadeRun[]}).lemmaFades);
 await expect.poll(async()=>(await fades()).some(fade=>fade.name==='v7-m-fade'&&fade.progress.some(value=>value>0&&value<1))).toBe(true);
 await expect.poll(()=>indicator.evaluate(node=>getComputedStyle(node).translate)).not.toBe(from);
 await page.goto(route('/insights?range=7',''));
 await expect(page.getByRole('region',{name:'Focused time'})).toBeVisible();
 await recordFade(page);
 await page.getByRole('radio',{name:'30 days',exact:true}).click();
 await expect.poll(async()=>(await fades()).some(fade=>fade.name==='v7-m-fade'&&fade.progress.some(value=>value>0&&value<1))).toBe(true);
});

test('Path switches tabs with a 120 ms opacity fade in reduced motion',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto(route('/p/real-analysis',''));
 await expect(page.getByRole('tabpanel',{name:'Plan'})).toBeVisible();
 await recordFade(page);
 await page.getByRole('tab',{name:/^Sessions \d+$/}).click();
 await expect(page.getByRole('tabpanel',{name:'Sessions'})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {lemmaFades:FadeRun[]}).lemmaFades.some(fade=>
  fade.name==='v7-m-fade'&&fade.duration===120&&fade.keys.includes('opacity')&&fade.progress.some(value=>value>0&&value<1)))).toBe(true);
});

test('Today daily targets interpolate height in Beta',async({page})=>{
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.goto(route('/'));
 const button=page.getByRole('button',{name:'Daily targets',exact:true});
 await expect(button).toHaveAttribute('aria-expanded','false');
 await button.scrollIntoViewIfNeeded();
 const id=await button.getAttribute('aria-controls');
 const heights=page.evaluate(async id=>{
  const panel=document.getElementById(id!)!;
  const trigger=document.querySelector<HTMLElement>('[aria-controls="'+id+'"]')!;
  const samples=[panel.getBoundingClientRect().height];
  trigger.click();
  const until=performance.now()+450;
  while(performance.now()<until){
   await new Promise(requestAnimationFrame);
   samples.push(panel.getBoundingClientRect().height);
  }
  return samples;
 },id);
 const frames=await heights;
 expect(frames[0]).toBe(0);
 expect(frames.at(-1)).toBeGreaterThan(0);
 expect(frames.some(height=>height>0&&height<frames.at(-1)!)).toBe(true);
});

for(const reduced of ['no-preference','reduce'] as const)test('Review advance has intermediate '+reduced+' frames without Beta',async({page},info)=>{
 await page.emulateMedia({reducedMotion:reduced});
 await page.goto(route('/review',''));
 await page.getByRole('button',{name:/^Start (review|manageable round),/}).click();
 await page.getByRole('button',{name:'Show answer',exact:true}).click();
 const card=page.getByRole('article',{name:'Review card',exact:true});
 const before=await card.getByRole('group',{name:'Question'}).textContent();
 await page.evaluate(()=>{
  const frames:{opacity:number;transform:string}[]=[];
  Object.assign(window,{lemmaReviewFrames:frames});
  const until=performance.now()+2500;
  const sample=()=>{
   for(const node of document.querySelectorAll('.v7-review-card')){
    const style=getComputedStyle(node);
    frames.push({opacity:Number(style.opacity),transform:style.transform});
   }
   if(performance.now()<until)requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
 });
 await page.getByRole('button',{name:/^Good, next in/}).click();
 await expect(card.getByRole('group',{name:'Question'})).not.toHaveText(before!);
 const intermediate=()=>page.evaluate(()=>(window as unknown as {lemmaReviewFrames:{opacity:number;transform:string}[]}).lemmaReviewFrames
  .filter(frame=>frame.opacity>0&&frame.opacity<1));
 await expect.poll(async()=>(await intermediate()).length).toBeGreaterThan(1);
 const result=await intermediate();
 await attachMotion(info,'review-advance-'+reduced,result);
 if(reduced==='reduce')expect(result.every(frame=>frame.transform==='none')).toBe(true);
 else expect(result.some(frame=>frame.transform!=='none')).toBe(true);
});
