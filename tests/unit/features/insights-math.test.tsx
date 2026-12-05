import {expect,it,vi} from 'vitest';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router';
import {SubjectRules,MostRevisitedLink} from '../../../src/features/insights/InkRules';

it('renders mathematical subject names as KaTeX, not literal TeX, with readable accessible names',()=>{
 const html=renderToStaticMarkup(<SubjectRules data={[{subject:{id:'algebra',name:'Algebra $\\mathbb{F}_p$',glyph:'A'},minutes:35}]} format={n=>n+' min'}/>);
 expect(html).toContain('class="katex"');
 expect(html).toContain('aria-label="Algebra 𝔽ₚ"');
 expect(html).not.toContain('aria-label="Algebra $');
});

it('expands only the selected row when a subject is also named Unassigned',()=>{
 const rows=[
  {subject:{id:'unassigned',name:'Unassigned',glyph:'∫'},minutes:30},
  {subject:{id:'custom-subject',name:'Unassigned',glyph:'U'},minutes:20},
 ];
 const host=document.createElement('div');
 const root=createRoot(host);
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 try{
  act(()=>root.render(<SubjectRules data={rows} format={n=>n+' min'}/>));
  const [bucket,custom]=host.querySelectorAll<HTMLButtonElement>('button[aria-label="Unassigned"]');
  act(()=>bucket.click());
  expect(bucket.classList.contains('break-words')).toBe(true);
  expect(custom.classList.contains('break-words')).toBe(false);
 }finally{
  act(()=>root.unmount());
  vi.unstubAllGlobals();
 }
});

it('typesets the most revisited mathematical concept and keeps a readable Atlas link',()=>{
 const html=renderToStaticMarkup(<MemoryRouter><MostRevisitedLink conceptName={'Uniform $\\ell^p$ convergence'} label="Uniform convergence"/></MemoryRouter>);
 expect(html).toContain('class="katex"');
 expect(html).toContain('Most revisited');
 expect(html).toContain('aria-label="Most revisited: Uniform ℓᵖ convergence"');
 expect(html).toContain('href="/atlas?');
 expect(html).not.toContain('Uniform $');
});
