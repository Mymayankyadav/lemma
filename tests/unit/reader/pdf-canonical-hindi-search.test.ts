// @vitest-environment node
import {readFile} from 'node:fs/promises';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {expect,it} from 'vitest';
import {searchPdfDocument} from '../../../src/features/reader/tools/pdfSearch';
import type {ReaderBook} from '../../../src/features/reader/shared/readingModel';

const composed='\u0958लम', decomposed='क\u093cलम';
const book={id:'book',title:'Hindi sample',pdf:true,pageCount:1,sections:[{id:'one',title:'Reading',ord:1,kind:'section',parentId:null,pageFrom:1,pageTo:1,minutes:{}}]} as ReaderBook;
it('finds a selectable Hindi PDF word with canonically equivalent input and retains the actual source quote',async()=>{
 expect(composed).not.toBe(decomposed);expect(composed.normalize('NFC')).toBe(decomposed.normalize('NFC'));
 const bytes=new Uint8Array(await readFile('tests/fixtures/reader/canonical-hindi-word.pdf'));
 const extracted=getDocument({data:bytes.slice(),useSystemFonts:true});
 try{
  const page=await (await extracted.promise).getPage(1);
  expect((await page.getTextContent()).items.flatMap(i=>'str' in i?[i.str]:[]).join('')).toBe(decomposed);
 }finally{await extracted.destroy();}
 const find=(query:string)=>searchPdfDocument(book,query,getDocument({data:bytes.slice(),useSystemFonts:true}),new AbortController().signal,()=>{},true);
 expect((await find('कलम')).length).toBe(0);
 expect((await find(decomposed)).map(hit=>hit.quote)).toEqual([decomposed]);
 expect((await find(composed)).map(hit=>hit.quote)).toEqual([decomposed]);
});
