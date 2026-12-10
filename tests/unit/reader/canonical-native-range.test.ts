import {expect,it} from 'vitest';
import {findReaderSearchMatch} from '../../../src/features/reader/tools/ReaderSearchHighlight';
import type {ReaderSearchHit} from '../../../src/features/reader/tools/search';

it.each([
 {name:'exact Hindi control',query:'क\u093cलम',text:['🌱 आरम्भ: क','\u093cलम समाप्त'],start:10,end:3,expectText:'क\u093cलम'},
 {name:'canonically equal Hindi',query:'\u0958लम',text:['🌱 आरम्भ: क','\u093cलम समाप्त'],start:10,end:3,expectText:'क\u093cलम'},
 {name:'different Hindi vowel control',query:'कुलम',text:['🌱 आरम्भ: क','\u093cलम समाप्त'],start:0,end:0,expectText:null},
 {name:'exact accented repeated source control',query:'cafe\u0301',text:['😀 e\u0301 cafe\u0301. cafe','\u0301 après'],start:13,end:1,expectText:'cafe\u0301',occurrence:1},
 {name:'canonical accent maps to original UTF16 across runs',query:'café',text:['😀 e\u0301 cafe\u0301. cafe','\u0301 après'],start:13,end:1,expectText:'cafe\u0301',occurrence:1},
])('$name',({query,text,start,end,expectText,occurrence=0})=>{
 const host=document.createElement('div');
 host.innerHTML='<div class="reader-pdf-page"><div class="textLayer" aria-label="Selectable text for PDF page 1"><span></span><span></span></div></div>';
 const runs=host.querySelectorAll('span');text.forEach((value,i)=>{runs[i].textContent=value});
 const hit={id:'test',bookId:'b',bookTitle:'Test',sectionId:'s',sectionTitle:'S',layer:'original',kind:'page',page:1,occurrence,snippet:'',rank:70} as ReaderSearchHit;
 const range=findReaderSearchMatch(host,{query,hit},undefined,true)?.ranges[0];
 console.log('actual native range',JSON.stringify({query,text:range?.toString(),start:range?.startOffset,end:range?.endOffset,occurrence}));
 if(!expectText){expect(range).toBeUndefined();return}
 expect(range?.toString()).toBe(expectText);
 expect(range?.startContainer).toBe(runs[0].firstChild);expect(range?.endContainer).toBe(runs[1].firstChild);
 expect(range?.startOffset).toBe(start);expect(range?.endOffset).toBe(end);
});
