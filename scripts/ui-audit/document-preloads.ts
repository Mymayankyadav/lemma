import {gzipSync} from 'node:zlib';
import type {Plugin} from 'vite';

export const DOCUMENT_PRELOAD_GZIP_BUDGET=24*1024;

export function documentPreloads(html:string,base:string):string[]{
 const links=html.match(/<link\b[^>]*>/gi)??[];
 return [...new Set(links.flatMap(link=>{
  if(!/\brel=["']modulepreload["']/.test(link))return [];
  const path=link.match(/\bhref=["']([^"']+)["']/)?.[1];
  return path?.startsWith(base)?[path.slice(base.length)]:[];
 }))];
}

/** Check the generated document, including Vite's automatic preload hints. */
export function documentPreloadBudget():Plugin{
 let base='/';
 return {
  name:'lemma-document-preload-budget',
  configResolved(config){base=config.base;},
  transformIndexHtml:{order:'post',handler(html,{bundle}){
   if(!bundle)return;
   const paths=documentPreloads(html,base);
   const bytes=paths.reduce((total,path)=>{
    const chunk=bundle[path];
    if(chunk?.type!=='chunk')throw new Error('Document preload is missing from the build: '+path);
    return total+gzipSync(chunk.code).byteLength;
   },0);
   if(bytes>DOCUMENT_PRELOAD_GZIP_BUDGET){
    throw new Error(`Document modulepreload budget: ${bytes} gzip bytes for ${paths.length} files (budget ${DOCUMENT_PRELOAD_GZIP_BUDGET}).`);
   }
  }},
 };
}
