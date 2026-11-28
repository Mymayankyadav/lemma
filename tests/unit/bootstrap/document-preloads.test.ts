// @vitest-environment node
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {expect,it} from 'vitest';
import {DOCUMENT_PRELOAD_GZIP_BUDGET,documentPreloads} from '../../../scripts/ui-audit/document-preloads';

it('keeps the generated production document preloads within the initial gzip budget',()=>{
 const temporary=mkdtempSync(resolve('.n293-preloads-'));
 try{
  const output=resolve(temporary,'dist');
  execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build','--outDir',output],{
   env:{...process.env,TMPDIR:temporary,VITE_ALLOW_FLAG_OVERRIDES:'0',VITE_FLAGS:''},timeout:50_000,
  });
  const paths=documentPreloads(readFileSync(resolve(output,'index.html'),'utf8'),'/lemma/');
  expect(paths.length).toBeGreaterThan(0);
  const bytes=paths.reduce((sum,path)=>sum+gzipSync(readFileSync(resolve(output,path))).byteLength,0);
  expect(bytes).toBeLessThanOrEqual(DOCUMENT_PRELOAD_GZIP_BUDGET);
 }finally{rmSync(temporary,{recursive:true,force:true});}
},60_000);
