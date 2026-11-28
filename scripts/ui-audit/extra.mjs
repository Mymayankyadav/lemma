// Supplementary audit probes (Day and Night): axe-core WCAG scan, heading/landmark outline,
// type and button-style inventories per scene. Reuses lib.mjs + catalog.mjs from the PR so scenes are identical.
//   AUDIT_SCHEME=dark|light AUDIT_OUT=... node extra.mjs <device> [core|all|scene-id...]
import {launchBrowser,newCtx,SCRATCH,pickDevices,applyInsets} from './lib.mjs';
import {openScene,applies} from './scene.mjs';
import {selectScenes} from './selection.mjs';
import {scanAccessibility,semanticRules} from './accessibility.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
const [,,devArg,...filters]=process.argv;
const dev=pickDevices(devArg)[0];
const semantics=process.env.AUDIT_AXE_RULES==='semantics';
const list=selectScenes(filters).filter(s=>(semantics||!s.loading)&&applies(s,dev));
if(!list.length)throw new Error('No scenes match '+filters.join(', '));
const inventory=()=>{
 const vis=e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>1&&r.height>1&&s.visibility!=='hidden'&&s.display!=='none'&&+s.opacity>0&&!e.closest('[inert],[aria-hidden=true]');};
 const heads=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')].filter(vis).map(h=>({l:+(h.getAttribute('aria-level')||h.tagName.slice(1)),t:(h.textContent||'').trim().slice(0,40)}));
 let skips=0;for(let i=1;i<heads.length;i++)if(heads[i].l>heads[i-1].l+1)skips++;
 const land={main:document.querySelectorAll('main,[role=main]').length,nav:document.querySelectorAll('nav,[role=navigation]').length,banner:document.querySelectorAll('header:not(main header):not(section header):not(article header),[role=banner]').length};
 const texts=[...document.querySelectorAll('body *')].filter(e=>vis(e)&&[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()));
 const type=new Map();for(const e of texts){const s=getComputedStyle(e);const k=`${s.fontFamily.split(',')[0].replace(/"/g,'').trim()}|${parseFloat(s.fontSize)}|${s.fontWeight}|${Math.round(parseFloat(s.lineHeight)||0)}`;type.set(k,(type.get(k)||0)+1);}
 const sizes=new Set(texts.map(e=>parseFloat(getComputedStyle(e).fontSize)));
 const btns=[...document.querySelectorAll('button,a[role=button],[role=button],a.v7-button,a[class*=btn],a[class*=button]')].filter(vis).filter(e=>{const r=e.getBoundingClientRect();return r.width>=40&&r.height>=24;});
 const bst=new Map();for(const e of btns){const s=getComputedStyle(e),r=e.getBoundingClientRect();const k=[s.backgroundColor,s.borderTopWidth+' '+s.borderTopStyle+' '+s.borderTopColor,s.borderTopLeftRadius,Math.round(r.height),parseFloat(s.fontSize),s.fontWeight,s.color].join(' · ');bst.set(k,(bst.get(k)||0)+1);}
 const dupIds=(()=>{const m=new Map();for(const e of document.querySelectorAll('[id]'))m.set(e.id,(m.get(e.id)||0)+1);return [...m].filter(([,n])=>n>1).map(([k])=>k).slice(0,5);})();
 const words=document.querySelector('main')?.innerText.split(/\s+/).filter(Boolean).length??0;
 const firstViewportWords=[...texts].filter(e=>{const r=e.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0;}).map(e=>[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(' ')).join(' ').split(/\s+/).filter(Boolean).length;
 return {heads,headingSkips:skips,h1:heads.filter(h=>h.l===1).length,land,typeStyles:type.size,typeTop:[...type].sort((a,b)=>b[1]-a[1]).slice(0,14),fontSizes:[...sizes].sort((a,b)=>a-b),buttonStyles:bst.size,buttonTop:[...bst].sort((a,b)=>b[1]-a[1]).slice(0,10),dupIds,wordsInMain:words,firstViewportWords};
};
const out=`${SCRATCH}/${semantics?'semantics':'extra'}`;mkdirSync(out,{recursive:true});
const b=await launchBrowser();const res={};
for(const sc of list){
 const ctx=await newCtx(b,dev);const p=await ctx.newPage();const rec={id:sc.id,group:sc.group,stepsFailed:[]};
 try{await applyInsets(ctx,p,dev);
  await openScene(p,sc);
  if(semantics&&!sc.loading){
   await p.waitForLoadState('networkidle');
   await p.evaluate(()=>document.fonts.ready);
  }
  rec.inv=await p.evaluate(inventory);
  rec.axe=await scanAccessibility(p,semantics?semanticRules:undefined);
  if(semantics&&rec.axe.length)process.exitCode=1;
 }catch(e){
  rec.error=String(e.message).split('\n')[0].slice(0,160);
  process.exitCode=1;
 }
 res[sc.id]=rec;console.log(dev,sc.id.padEnd(28),rec.error?'ERR '+rec.error:`axe ${rec.axe?.length} rules · type ${rec.inv?.typeStyles} · btn ${rec.inv?.buttonStyles} · h1 ${rec.inv?.h1}`);
 await ctx.close();writeFileSync(`${out}/${dev}.json`,JSON.stringify(res));
}
await b.close();
