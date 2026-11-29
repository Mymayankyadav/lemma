import {expect,test} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {NOW} from './v7-scenes';

const atlas=(query='',theme='graph')=>`/lemma/?demo=1&flags=v7Shell&theme=${theme}#/atlas${query}`;
test.beforeEach(async({page})=>{await setBetaTesting(page);await page.clock.setFixedTime(NOW);});

for(const [width,height] of [[390,844],[1180,788]])for(const theme of ['graph','graph-night']){
 test(`Atlas labels fit and have halos at ${width} × ${height} in ${theme}`,async({page})=>{
  await page.setViewportSize({width,height});
  await page.goto(atlas('',theme));
  const sky=page.locator('.v7-atlas-sky');
  await expect(sky).toHaveAttribute('data-drawn-extent',/.+/);
  const labels=sky.locator('.v7-atlas-labels');
  await expect(labels.locator('text[data-kind="subject"]').first()).toBeVisible();
  await expect.poll(()=>labels.locator('text[data-kind="concept"]').count()).toBeGreaterThanOrEqual(4);
  await page.evaluate(()=>document.fonts.ready);
  const layout=await labels.evaluate(layer=>{
   const canvas=layer.parentElement!.querySelector('canvas')!.getBoundingClientRect();
   const controls=Array.from(layer.closest('main')!.querySelectorAll('.v7-atlas-toolbar-actions,.v7-atlas-nearby-subject'))
    .map(node=>node.getBoundingClientRect());
   const boxes=Array.from(layer.querySelectorAll('text')).map(node=>{
    const rect=node.getBoundingClientRect(),style=getComputedStyle(node),halo=parseFloat(style.strokeWidth)/2;
    return {name:node.textContent,left:rect.left-halo,right:rect.right+halo,top:rect.top-halo,bottom:rect.bottom+halo,
     font:parseFloat(style.fontSize),halo,stroke:style.stroke,visible:parseFloat(style.opacity)>0&&rect.width>0&&rect.height>0};
   });
   return {
    clipped:boxes.filter(b=>b.left<Math.max(0,canvas.left)||b.right>Math.min(innerWidth,canvas.right)||b.top<Math.max(0,canvas.top)||b.bottom>Math.min(innerHeight,canvas.bottom)),
    overlaps:boxes.flatMap((a,i)=>boxes.slice(i+1).filter(b=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom).map(b=>[a.name,b.name])),
    underControls:boxes.filter(a=>controls.some(b=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom)),
    unreadable:boxes.filter(b=>b.font<12||b.halo<1||b.stroke==='none'||!b.visible),
   };
  });
  expect(layout).toEqual({clipped:[],overlaps:[],underControls:[],unreadable:[]});
 });
}

test('Atlas exposes search and list above the map and keeps its filters in Layers',async({page})=>{
 await page.goto(atlas());
 const controls=page.getByRole('group',{name:'Map controls'});
 await expect(controls.getByRole('button')).toHaveCount(2);
 for(const name of ['Layers','Recentre map'])await expect(controls.getByRole('button',{name,exact:true})).toBeVisible();
 const search=page.getByRole('button',{name:'Search the Atlas',exact:true});
 await search.click();
 await expect(page.getByRole('searchbox',{name:'Find a concept'})).toBeFocused();
 await page.keyboard.press('Escape');
 await expect(search).toBeFocused();
 const layer=page.getByRole('dialog',{name:'Layers'});
 await controls.getByRole('button',{name:'Layers'}).click();
 await expect(layer.getByRole('radio',{name:'Constellations'})).toBeChecked();
 await expect(layer.getByRole('radio',{name:'Themes'})).toBeVisible();
 await expect(layer.getByRole('radio',{name:'Bridges'})).toBeVisible();
 await layer.getByRole('button',{name:'More map options'}).click();
 await layer.getByRole('button',{name:'Shaky',exact:true}).click();
 await expect(layer.getByRole('button',{name:'Shaky',exact:true})).toHaveAttribute('aria-pressed','true');
 await layer.getByRole('button',{name:'All concepts',exact:true}).click();
 await layer.getByRole('button',{name:'Jump to subject'}).click();
 await layer.getByRole('button',{name:'Topology',exact:true}).click();
 await expect(layer).toHaveCount(0);
 await expect(page.locator('.v7-atlas-labels text[data-kind="subject"]').filter({hasText:/^Topology$/})).toBeVisible();
 await controls.getByRole('button',{name:'Recentre map'}).click();
 await page.getByRole('button',{name:'List',exact:true}).click();
 await expect(page.getByRole('region',{name:'Concept list'})).toBeVisible();
 await page.getByRole('button',{name:'Back to map'}).click();
 await expect(page.getByRole('button',{name:'List',exact:true})).toBeFocused();
});

test('the current concept peeks above the dock and keeps diagnostics behind Details',async({page})=>{
 await page.goto(atlas('?id=concept-compactness'));
 const peek=page.getByRole('region',{name:'Compactness',exact:true});
 await expect(peek.getByText('In progress · step 3 of 4',{exact:true})).toBeVisible();
 await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeVisible();
 await expect(peek.getByRole('link',{name:'Continue with tutor'})).toBeVisible();
 const details=peek.getByRole('button',{name:'Details',exact:true});
 await expect(details).toHaveCount(0);
 await peek.getByRole('button',{name:'Show neighbours and actions'}).click();
 await expect(peek.getByText('You’ve started studying this concept.',{exact:true})).toBeVisible();
 await expect(peek.getByText('Next step',{exact:true})).toBeVisible();
 await expect(details).toHaveAttribute('aria-expanded','false');
 await expect(peek.getByRole('region',{name:'Knowledge facets'})).toHaveCount(0);
 await details.click();
 const facets=peek.getByRole('region',{name:'Knowledge facets'});
 await expect(facets.getByRole('heading',{name:'Facets'})).toBeVisible();
 await expect(facets.getByRole('button',{name:/^Kind: /})).toBeVisible();
 await expect(facets.getByText(/gap 0\./)).toBeVisible();
 await expect(facets.getByRole('button',{name:'Copy probe prompt'})).toBeVisible();
 await details.click();
 await expect(facets).toHaveCount(0);
});
