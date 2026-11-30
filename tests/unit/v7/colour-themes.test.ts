import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {contrast} from '../../../scripts/brand/lemma-mark.mjs';
import source from '../../../src/ui/v7/design-tokens.json';
import {colourThemes} from '../../../src/styles/colourThemes';

describe('the four supplied colour themes',()=>{
 it('offers both day and night in each family from one token source',()=>{
  expect(colourThemes.map(theme=>theme.id)).toEqual(['warm-paper','warm-graphite','warm-graphite-oled','catppuccin-latte','catppuccin-latte-dark','catppuccin-latte-dark-oled']);
  for(const theme of colourThemes){
   expect(theme.name).toBe(source.colourThemes[theme.id].name);
   expect(theme.preview).toEqual(source.colourThemes[theme.id].preview);
  }
 });

 for(const theme of colourThemes)it(`paints saved ${theme.name} before React starts`,()=>{
  const html=readFileSync('index.html','utf8').replaceAll('__PAPER_DAY__','#FAF9F5').replaceAll('__PAPER_NIGHT__','#262624').replace('__COLOUR_THEMES__',JSON.stringify(colourThemes));
  const page=new DOMParser().parseFromString(html,'text/html');
  const values=new Map([['lemma.ui',JSON.stringify({mode:theme.mode,family:theme.family})],['lemma.v7.beta-testing','1']]);
  const storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)};
  const boot=new Function('document','location','localStorage','matchMedia',page.head.querySelector('script:not([type])')!.textContent!);
  boot(page,{search:''},storage,()=>({matches:false}));
  expect(page.documentElement.dataset.colourTheme).toBe(theme.id);
  expect(page.documentElement.style.getPropertyValue('--lemma-paper')).toBe(theme.preview.page);
  expect(page.documentElement.hasAttribute('data-v7-beta')).toBe(true);
  expect([...page.querySelectorAll('meta[name="theme-color"]')].map(meta=>meta.getAttribute('content'))).toEqual([theme.preview.page,theme.preview.page]);
 });

 for(const theme of colourThemes)it(`${theme.name} satisfies the semantic contrast requirements`,()=>{
  const raw:Record<string,{$value:string}>={...source.raw[theme.mode],...source.uiFoundations.raw[theme.mode],...source.colourThemes[theme.id].raw};
  for(const role of Object.values(source.role)){
   if(!('lemma.contrastPairs' in role.$extensions))continue;
   for(const pair of role.$extensions['lemma.contrastPairs']){
    expect(contrast(raw[pair.foreground].$value,raw[pair.background].$value),`${pair.foreground} on ${pair.background}`).toBeGreaterThanOrEqual(pair.minimum);
   }
  }
 });
});
