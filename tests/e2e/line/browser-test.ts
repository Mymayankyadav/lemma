import {fileURLToPath} from 'node:url';
import {expect,test as base} from '@playwright/test';
import {build} from 'vite';

type Bundle=Map<string,string>;
export const test=base.extend<{show:(view:string,night?:boolean)=>Promise<void>},{bundle:Bundle}>({
  bundle:[async({},use)=>{
    const output=await build({configFile:false,logLevel:'silent',define:{
      'process.env.NODE_ENV':'"production"','import.meta.env.VITE_ALLOW_FLAG_OVERRIDES':'"1"'},
      build:{write:false,modulePreload:false,minify:false,cssCodeSplit:false,
        rollupOptions:{input:fileURLToPath(new URL('./browser-harness.tsx',import.meta.url))}}});
    const bundle:Bundle=new Map();
    for (const file of (Array.isArray(output)?output[0]:output as {output:unknown[]}).output as {
      type:string;fileName:string;isEntry?:boolean;code?:string;source?:string}[]) {
      if (file.type==='chunk') {
        bundle.set('/'+file.fileName,file.code!);
        if (file.isEntry) bundle.set('entry',file.fileName);
      } else if (file.fileName.endsWith('.css')) bundle.set('/styles.css',String(file.source));
    }
    await use(bundle);
  },{scope:'worker',timeout:60_000}],
  show:async({page,bundle},use)=>{
    await page.route('https://line.example/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      if (path==='/') return route.fulfill({contentType:'text/html',body:`<!doctype html>
        <html data-v7 data-v8 data-v12 data-line><head><meta charset="utf-8"><link rel="stylesheet" href="/styles.css">
        <style>body{margin:0;padding-bottom:var(--dock-safe-area)}*{box-sizing:border-box}</style></head>
        <body><div id="app"></div><script type="module" src="/${bundle.get('entry')}"></script></body></html>`});
      if (/^\/lemma\/fonts\/line\/(?:fonts\.css|(?:anek-latin|stix-two-text|noto-sans-math)\.woff2)$/.test(path)) {
        return route.fulfill({path:fileURLToPath(new URL('../../../public/'+path.slice(7),import.meta.url))});
      }
      if (!bundle.has(path)) return route.abort();
      await route.fulfill({contentType:path.endsWith('.js')?'text/javascript':'text/css',body:bundle.get(path)});
    });
    await use(async(view,night=false)=>{
      await page.goto('https://line.example/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,popOut&view='+view);
      await page.evaluate(n=>{document.body.dataset.v8Theme=n?'warm-graphite':'warm-paper';},night);
      await expect(page.getByRole('navigation',{name:'Places'})).toBeVisible();
    });
  },
});
export {expect};
