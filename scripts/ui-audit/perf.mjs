// Cold-load performance probe: FCP, LCP, TBT (long tasks), CLS, bytes and requests by type for a
// cold visit to a route, phone profile with 4x CPU and "Fast 4G"-like network. Run on an idle machine; 3 runs, median.
//   AUDIT_OUT=... node perf.mjs <device> [hash ...]
import {launchBrowser,newCtx,address,SCRATCH,NOW,pickDevices} from './lib.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
const [,,devArg,...hashes]=process.argv;const dev=pickDevices(devArg)[0];
const routes=hashes.length?hashes:['/','/projects','/calendar?view=day&date=2026-11-09','/review','/insights','/atlas','/p/real-analysis','/settings'];
const b=await launchBrowser();const out={};
for(const h of routes){
 const runs=[];
 for(let i=0;i<3;i++){
  const ctx=await newCtx(b,dev);await ctx.route('**/sw.js',r=>r.abort());const p=await ctx.newPage();const c=await ctx.newCDPSession(p);
  await c.send('Network.enable');await c.send('Network.setCacheDisabled',{cacheDisabled:true});await c.send('Emulation.setCPUThrottlingRate',{rate:4});
  await c.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1.6*1000*1000/8,uploadThroughput:750*1000/8});
  const bytes={};let reqs=0;const types=new Map();
  c.on('Network.loadingFinished',e=>{const t=types.get(e.requestId)||'other';bytes[t]=(bytes[t]||0)+e.encodedDataLength;reqs++;});
  c.on('Network.responseReceived',e=>types.set(e.requestId,e.type));
  await p.addInitScript(()=>{window.__perf={lcp:0,cls:0,long:[],fcp:null,shifts:[]};
   new PerformanceObserver(l=>{for(const e of l.getEntries())if(e.name==='first-contentful-paint')window.__perf.fcp=e.startTime}).observe({type:'paint',buffered:true});
   new PerformanceObserver(l=>{for(const e of l.getEntries())window.__perf.lcp=e.startTime}).observe({type:'largest-contentful-paint',buffered:true});
   new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput){window.__perf.cls+=e.value;for(const src of e.sources||[]){const n=src.node;window.__perf.shifts.push([Math.round(e.startTime),+e.value.toFixed(3),n&&n.nodeType===1?(n.tagName.toLowerCase()+'.'+[...n.classList].slice(0,2).join('.')):String(n&&n.nodeName)]);}}}).observe({type:'layout-shift',buffered:true});
   new PerformanceObserver(l=>{for(const e of l.getEntries())window.__perf.long.push([e.startTime,e.duration])}).observe({type:'longtask',buffered:true});});
  await p.clock.setFixedTime(NOW);
  const t0=Date.now();
  await p.goto(address(h),{waitUntil:'load'});
  await p.locator('#main-content').waitFor({timeout:30000}).catch(()=>{});
  await p.waitForTimeout(4000);
  const m=await p.evaluate(()=>{const f=window.__perf;const fcp=f.fcp??performance.getEntriesByName('first-contentful-paint')[0]?.startTime??null;
   const tbt=f.long.filter(([s])=>s>=(fcp??0)).reduce((a,[,d])=>a+Math.max(0,d-50),0);
   return {fcp,lcp:f.lcp,cls:f.cls,tbt,longTasks:f.long.length,domNodes:document.querySelectorAll('*').length,shifts:f.shifts.sort((a,b)=>b[1]-a[1]).slice(0,5)};});
  runs.push({...m,wall:Date.now()-t0,reqs,kb:Object.fromEntries(Object.entries(bytes).map(([k,v])=>[k,Math.round(v/1024)])),totalKb:Math.round(Object.values(bytes).reduce((a,b)=>a+b,0)/1024)});
  await ctx.close();
 }
 const med=k=>runs.map(r=>r[k]).sort((a,b)=>a-b)[1];
 out[h]={fcp:Math.round(med('fcp')),lcp:Math.round(med('lcp')),tbt:Math.round(med('tbt')),cls:+med('cls').toFixed(3),totalKb:med('totalKb'),reqs:med('reqs'),domNodes:med('domNodes'),kb:runs[1].kb,runs};
 console.log(dev,h.padEnd(36),'FCP',out[h].fcp,'LCP',out[h].lcp,'TBT',out[h].tbt,'CLS',out[h].cls,'KB',out[h].totalKb,'reqs',out[h].reqs,'DOM',out[h].domNodes);
}
mkdirSync(SCRATCH+'/perf',{recursive:true});writeFileSync(SCRATCH+'/perf/'+dev+'.json',JSON.stringify(out,null,1));
await b.close();
