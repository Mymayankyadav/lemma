// Before/after preview of the 05_DESIGN_SPEC.md targets (derived from PR #1901's palette.mjs).
// Injects proposed tokens + structural fixes as CSS into the running app (nothing in src/ is edited), screenshots and
// re-measures with metrics.mjs.   AUDIT_OUT=... node preview.mjs [--dev=phone-p,ipad-l] [--themes=dark,light] [--scenes=a,b]
import {launchBrowser,openHash,newCtx,applyInsets,SCRATCH} from './lib.mjs';
import {measure} from './metrics.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
const out=SCRATCH+'/preview';mkdirSync(out,{recursive:true});
const NIGHT=`html[data-v7][data-theme="graph-night"]{
 --v7-role-surface-sunken:#1C1C1A;--v7-role-surface-page:#262624;--v7-role-surface-raised:#333331;--v7-role-surface-muted:#333331;
 --v7-role-surface-overlay:#3B3B39;--v7-role-surface-lifted:#444341;--v7-role-surface-muted-hover:#3B3B39;--v7-role-state-hover:#3B3B39;
 --v7-role-state-lifted-hover:#4C4B49;--v7-role-border-subtle:#50504D;--v7-role-border-default:#93938B;
 --v7-role-text-secondary:#CAC9C1;--v7-role-text-tertiary:#A7A79F;--v7-role-selection-subtle:#4C3940;--accent-subtle:#4C3940;
 --v7-role-selection-hover:#56424A;--v7-role-selection-fg:#F2B8CB;--v7-role-focus-ring:#F9F9F5;--v7-role-viz-neutral:#7E7D76;
 --preview-paper-line:#2B2B29;}`;
const DAY=`html[data-v7][data-theme="graph"]{
 --v7-role-surface-page:#F6F4F0;--v7-role-surface-sunken:#EEEDE7;--v7-role-surface-muted:#F6F4F0;
 --v7-role-border-subtle:#DAD7CF;--v7-role-border-default:#7D7C76;--v7-role-text-tertiary:#706F6A;
 --v7-role-selection-subtle:#F6E8EC;--accent-subtle:#F6E8EC;--v7-role-selection-fg:#7E3150;--v7-role-focus-ring:#181716;
 --info:#2D5E8C;--preview-paper-line:#EFEDE7;}`;
const FIXES=`
html[data-v7] body{--v7-default-grid:linear-gradient(to right,var(--preview-paper-line) 1px,transparent 1px),linear-gradient(to bottom,var(--preview-paper-line) 1px,transparent 1px)}
html[data-v7] :is(h1,h2,main)[tabindex="-1"]:is(:focus,:focus-visible){outline:none!important;box-shadow:none!important}
html[data-v7] :is(input,textarea):focus-visible{outline:none!important;border-color:var(--v7-role-focus-ring)!important;box-shadow:0 0 0 1px var(--v7-role-focus-ring)!important}
html[data-v7] .v7-dock{background:var(--v7-role-surface-overlay)}
html[data-v7] body::after{content:"";position:fixed;left:0;right:0;bottom:0;height:calc(104px + env(safe-area-inset-bottom));pointer-events:none;z-index:19;
 background:linear-gradient(to bottom,transparent,var(--v7-role-surface-page) 62%)}
@media (min-width:700px){html[data-v7] body::after{display:none}}`;
const scenes=[['today','/',[]],['paths','/projects',[]],['path-plan','/p/real-analysis',[]],['calendar-week','/calendar?view=week&date=2026-11-09',[]],
 ['review-hub','/review',[]],['settings-appearance','/settings?section=appearance',[]],['capture-typed','/',['click:Capture','fill:Read Rudin chapter 4']],
 ['progress','/insights',[]],['cards','/cards',[]]];
const arg=n=>process.argv.find(a=>a.startsWith('--'+n+'='))?.split('=')[1].split(',');
const b=await launchBrowser();const rows={};
for(const theme of arg('themes')??['dark','light'])for(const dev of arg('dev')??['phone-p','ipad-l'])for(const [id,hash,steps] of scenes){
 if(arg('scenes')&&!arg('scenes').includes(id))continue;
 for(const variant of ['before','after']){
  const ctx=await newCtx(b,dev,{colorScheme:theme,motion:false});
  const p=await ctx.newPage();
  try{
   await applyInsets(ctx,p,dev);await openHash(p,hash,{colorScheme:theme});
   if(variant==='after'){await p.addStyleTag({content:(theme==='dark'?NIGHT:DAY)+FIXES});await p.waitForTimeout(300);}
   for(const s of steps){const i=s.indexOf(':');const k=s.slice(0,i),v=s.slice(i+1);
    if(k==='click')await p.getByRole('button',{name:v,exact:true}).first().click({timeout:4000}).catch(()=>{});
    if(k==='fill')await p.locator('textarea').first().fill(v).catch(()=>{});await p.waitForTimeout(450);}
   await p.waitForTimeout(500);
   await p.screenshot({path:`${out}/${theme}-${dev}-${id}-${variant}.png`,animations:'disabled'});
   const m=await p.evaluate(measure);
   (rows[`${theme}|${dev}|${id}`]??={})[variant]={surface:m.layers.medianSurface,border:m.layers.medianBorder,weak:m.layers.weakSeparation,textFail:m.text.fail,textMin:m.text.minRatio,textMedian:m.text.median,pink:m.pinkEdgeCount,focus:m.focus?.el??null,focusVisible:m.focus?.focusVisible??null};
  }catch(e){console.log('ERR',theme,dev,id,variant,String(e.message).split('\n')[0]);}
  await ctx.close();
 }
 console.log(theme,dev,id,JSON.stringify(rows[`${theme}|${dev}|${id}`]));
}
writeFileSync(`${out}/summary.json`,JSON.stringify(rows,null,1));
await b.close();
