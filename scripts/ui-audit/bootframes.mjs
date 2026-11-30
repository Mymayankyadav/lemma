// Cold-load frames: what a person sees at fixed times on the throttled phone profile.
import {launchBrowser,newCtx,address,SCRATCH,NOW,pickDevices} from './lib.mjs';
const dev=pickDevices('phone-p')[0];const b=await launchBrowser();
const ctx=await newCtx(b,dev);await ctx.route('**/sw.js',r=>r.abort());const p=await ctx.newPage();const c=await ctx.newCDPSession(p);
await c.send('Network.enable');await c.send('Network.setCacheDisabled',{cacheDisabled:true});await c.send('Emulation.setCPUThrottlingRate',{rate:4});
await c.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1.6*1000*1000/8,uploadThroughput:750*1000/8});
await p.clock.setFixedTime(NOW);
const t0=Date.now();const nav=p.goto(address('/'),{waitUntil:'commit'});await nav;
const marks=[1500,3000,4500,6300,7300];const info=[];
for(const m of marks){const wait=m-(Date.now()-t0);if(wait>0)await p.waitForTimeout(wait);
 const at=Date.now()-t0;await p.screenshot({path:process.argv[2]+'/boot-'+m+'.png'});
 info.push([m,at,await p.evaluate(()=>({splash:!!document.querySelector('[data-loading-surface="boot"]')&&getComputedStyle(document.querySelector('[data-loading-surface="boot"]')).display!=='none',main:document.querySelector('#main-content')?.className||null,fallback:document.querySelector('[data-loading-surface]')?.getAttribute('data-loading-surface')||null,text:(document.body.innerText||'').trim().replace(/\s+/g,' ').slice(0,80)}))]);}
console.log(JSON.stringify(info,null,0));await b.close();
