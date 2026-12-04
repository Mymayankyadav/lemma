// Layout-shift cause probe: same cold-load profile as perf.mjs; for every shift, records each moved
// node's previous and current rect, plus what was inserted into or resized inside #main-content just before it.
//   AUDIT_OUT=... node shiftprobe.mjs <device> [hash ...]
import {launchBrowser,newCtx,address,SCRATCH,NOW,pickDevices} from './lib.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
const [,,devArg,...hashes]=process.argv;const dev=pickDevices(devArg)[0];
const routes=hashes.length?hashes:['/','/review','/p/real-analysis'];
const b=await launchBrowser();const out={};
for(const h of routes){
 const ctx=await newCtx(b,dev);await ctx.route('**/sw.js',r=>r.abort());const p=await ctx.newPage();const c=await ctx.newCDPSession(p);
 await c.send('Network.enable');await c.send('Network.setCacheDisabled',{cacheDisabled:true});await c.send('Emulation.setCPUThrottlingRate',{rate:4});
 await c.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1.6*1000*1000/8,uploadThroughput:750*1000/8});
 await p.addInitScript(()=>{
  const d=n=>n&&n.nodeType===1?(n.tagName.toLowerCase()+(n.className&&typeof n.className==='string'?'.'+n.className.trim().split(/\s+/).slice(0,3).join('.'):'')+(n.textContent?' “'+n.textContent.trim().replace(/\s+/g,' ').slice(0,60)+'”':'')):String(n&&n.nodeName);
  const r=x=>x?[Math.round(x.x),Math.round(x.y),Math.round(x.width),Math.round(x.height)]:null;
  window.__s={shifts:[],muts:[]};
  new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput){const main=document.querySelector('#main-content');
   window.__s.shifts.push({t:Math.round(e.startTime),v:+e.value.toFixed(3),src:(e.sources||[]).map(s=>({n:d(s.node),prev:r(s.previousRect),cur:r(s.currentRect)})),
    mainKids:main?[...main.querySelectorAll(':scope > * , :scope > * > *')].slice(0,14).map(k=>d(k).slice(0,70)+' h='+Math.round(k.getBoundingClientRect().height)):[]});}}).observe({type:'layout-shift',buffered:true});
  const mo=new MutationObserver(ms=>{const t=Math.round(performance.now());for(const m of ms)for(const n of m.addedNodes)if(n.nodeType===1&&n.closest&&n.closest('#main-content,#root'))window.__s.muts.push([t,d(n).slice(0,90),Math.round(n.getBoundingClientRect().height),Math.round(n.getBoundingClientRect().y)]);});
  document.addEventListener('DOMContentLoaded',()=>mo.observe(document.body,{childList:true,subtree:true}));
 });
 await p.clock.setFixedTime(NOW);
 await p.goto(address(h),{waitUntil:'load'});
 await p.locator('#main-content').waitFor({timeout:30000}).catch(()=>{});
 await p.waitForTimeout(5000);
 const s=await p.evaluate(()=>window.__s);
 const big=s.shifts.filter(x=>x.v>=0.01);
 const tmin=big.length?big[0].t-1200:0, tmax=big.length?big[big.length-1].t+50:0;
 out[h]={shifts:big,mutsBefore:s.muts.filter(m=>m[0]>=tmin&&m[0]<=tmax&&m[2]>0).slice(-40)};
 console.log('==',h); for(const x of big){console.log(' shift',x.t,x.v); for(const q of x.src)console.log('   ',q.n.slice(0,80),q.prev,'->',q.cur);}
 for(const m of out[h].mutsBefore.slice(-14))console.log('   + ',m[0],m[1],'h',m[2],'y',m[3]);
 await ctx.close();
}
mkdirSync(SCRATCH+'/perf',{recursive:true});writeFileSync(SCRATCH+'/perf/shift-causes-'+dev+'.json',JSON.stringify(out,null,1));
await b.close();
