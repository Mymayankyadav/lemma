import {expect,test,type Page} from '@playwright/test';
import type {ParkedThought} from '../../../src/data/parked-thoughts/contract';
import type {QuickCapture} from '../../../src/data/quick-captures/contract';

const fullText='A compact set\nEvery open cover has a finite subcover.\nThe last line is part of the note.';
const titles=['Call the library','Buy graph paper',fullText,'A handwritten proof'];
const route='/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch#/more/notebook';

async function begin(page:Page,count=4){
  // Use the two demo adapters' own snapshots. Never replace the user's choices on reload.
  await page.addInitScript(({count,titles})=>{
    if(!location.pathname.startsWith('/lemma/')||sessionStorage.getItem('notes-fixture-ready'))return;
    const thoughts:ParkedThought[]=[],captures:QuickCapture[]=[];
    for(let i=0;i<count;i++){
      const text=titles[i]??(i>=100?'An older needle '+i:'Lecture '+i);
      const createdAt=new Date(Date.now()-i*60000).toISOString();
      const common={id:crypto.randomUUID(),createdAt,status:'open' as const,version:1,resolvedAt:null};
      if(i%2===0)thoughts.push({...common,text,studyEntryId:null,destinationKind:null,destinationId:null,updatedAt:createdAt});
      else captures.push({...common,body:text,outcome:null,attachments:i===3
        ?[{id:crypto.randomUUID(),name:'handwritten.jpg',mime:'image/jpeg',bytes:120}]:[]});
    }
    sessionStorage.setItem('lemma.v6.demo.parked-thoughts.v1',JSON.stringify({schema:1,thoughts}));
    sessionStorage.setItem('lemma.v7.demo.quick-captures.v1',JSON.stringify(captures));
    sessionStorage.setItem('notes-fixture-ready','1');
  },{count,titles});
  await page.goto(route);
  await expect(page.getByRole('heading',{name:'Kept notes',exact:true})).toBeVisible();
  await expect(page.locator('.ln-kept-open')).toHaveCount(Math.min(count,50));
}

async function state(page:Page){
  return page.evaluate(()=>{
    const read=(key:string)=>JSON.parse(sessionStorage.getItem(key)??'null');
    return {
      thoughts:read('lemma.v6.demo.parked-thoughts.v1').thoughts as ParkedThought[],
      captures:read('lemma.v7.demo.quick-captures.v1') as QuickCapture[],
      tasks:(read('lemma.v6.demo.tasks.v1')?.tasks??[]) as Array<{id:string;title:string}>,
      cards:(read('lemma.demo.authored-cards.v1')?.notes??[]).map(({note}:{note:Record<string,unknown>})=>note),
    };
  });
}

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});
async function menu(page:Page,title:string){
  await page.locator('.ln-kept-row').filter({hasText:title})
    .getByRole('button',{name:'Make it a task, a card, or drop it'}).click();
}
async function undo(page:Page,receipt:string){
  await expect(page.getByText(receipt,{exact:true})).toBeVisible();
  await button(page,'Undo').click();
  await expect(page.getByText('Undone',{exact:true})).toBeVisible();
}

test('the notebook pages both sources in order and searches beyond their first cursors',async({page})=>{
  await begin(page,102);
  const rows=page.locator('.ln-kept-open strong'),more=button(page,'Show more');
  await expect(rows.first()).toHaveText('Call the library');
  await expect(rows.nth(1)).toHaveText('Buy graph paper');
  await expect(rows.last()).toHaveText('Lecture 49');
  await more.click();
  await expect(rows).toHaveCount(100);
  await expect(rows.last()).toHaveText('Lecture 99');
  await more.click();
  await expect(rows).toHaveCount(102);
  await expect(more).toHaveCount(0);
  expect(new Set(await rows.allTextContents()).size).toBe(102);
  await page.reload();
  await expect(rows).toHaveCount(50);
  await button(page,'Search notes').click();
  const input=page.locator('.ln-frame .ln-bar textarea');
  await expect(input).toHaveValue('find in notes: ');
  await input.fill('find in notes: needle');
  await button(page,'Find').click();
  await expect(page).toHaveURL(/#\/more\/notebook\?q=needle$/);
  await expect(rows).toHaveText(['An older needle 100','An older needle 101']);
});

test('read the whole parked thought, then confirm a task and undo its conversion',async({page})=>{
  await begin(page);
  await page.getByRole('button',{name:/^A compact set Parked/}).click();
  await expect(page.locator('.ln-note-reading p')).toHaveText(fullText);
  await button(page,'Note actions').click();
  await button(page,'Something to do from it').click();
  const task=page.getByRole('textbox',{name:'Task',exact:true});
  await expect(task).toHaveValue('A compact set');
  await task.fill('Prove compactness for the interval');
  const before=await state(page);
  expect(before.tasks.some(row=>row.title==='Prove compactness for the interval')).toBe(false);
  await button(page,'Keep this task').click();
  await expect(page.getByText('Task kept',{exact:true})).toBeVisible();
  expect(before.thoughts[1]).toMatchObject({status:'open',text:fullText,version:1});
  const converted=await state(page);
  const matches=converted.tasks.filter(row=>row.title==='Prove compactness for the interval');
  expect(matches).toHaveLength(1);
  expect(converted.thoughts[1]).toMatchObject({status:'converted',destinationId:matches[0].id,version:2});
  await expect(page.locator('.ln-kept-open strong',{hasText:'A compact set'})).toHaveCount(0);
  await undo(page,'Task kept');
  await expect(page.getByRole('button',{name:/^A compact set Parked/})).toBeVisible();
  const restored=await state(page);
  expect(restored.tasks.some(row=>row.id===matches[0].id)).toBe(false);
  expect(restored.thoughts[1]).toMatchObject({text:fullText,id:before.thoughts[1].id,status:'open',destinationId:null,version:3});
});

test('the existing card editor keeps a chosen path and answer, then undoes only the card',async({page})=>{
  await begin(page);
  const before=await state(page);
  await menu(page,'Buy graph paper');
  await button(page,'A card from it').click();
  const editor=page.getByRole('dialog',{name:'New card',exact:true});
  const front=editor.getByRole('textbox',{name:'Front',exact:true}),back=editor.getByRole('textbox',{name:'Back',exact:true});
  await expect(front).toHaveValue('Buy graph paper');
  await expect(back).toHaveValue('');
  await front.fill('Which paper has a grid?');
  await back.fill('Graph paper');
  await editor.getByRole('button',{name:/^Path:/}).click();
  await page.getByRole('dialog',{name:'Path',exact:true}).getByRole('radio',{name:'Real Analysis',exact:true}).click();
  await expect(editor.getByRole('button',{name:'Path: Real Analysis'})).toBeVisible();
  expect((await state(page)).cards).toEqual([]);
  await button(page,'Create card').click();
  await expect(page.getByText('Card kept',{exact:true})).toBeVisible();
  const kept=await state(page);
  expect(kept.cards).toEqual([expect.objectContaining({front:'Which paper has a grid?',back:'Graph paper',status:'active',projectSlug:'real-analysis'})]);
  expect(kept.captures).toEqual(before.captures);
  await undo(page,'Card kept');
  const after=await state(page);
  expect(after.cards).toEqual([expect.objectContaining({noteId:kept.cards[0].noteId,status:'deleted'})]);
  expect(after.captures).toEqual(before.captures);
});

test('dropping a photo retains its attachment metadata and Undo reopens that same capture',async({page})=>{
  await begin(page);
  const photo=page.getByRole('button',{name:/^A handwritten proof A photo/});
  const original=(await state(page)).captures[1];
  await photo.click();
  await expect(page.getByRole('alert')).toHaveText('This example has no stored file.');
  await button(page,'Note actions').click();
  expect((await state(page)).captures[1]).toEqual(original);
  await button(page,'Drop').click();
  await expect(photo).toHaveCount(0);
  expect((await state(page)).captures[1]).toMatchObject({...original,status:'dismissed',version:2,resolvedAt:expect.any(String)});
  await undo(page,'Dropped');
  await expect(photo).toBeVisible();
  expect((await state(page)).captures[1]).toEqual({...original,version:3});
});

test('leaving task suggestions alone persists without converting either note',async({page})=>{
  await begin(page);
  await button(page,'Leave them').click();
  await expect(button(page,'Leave them')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.ln-kept-open')).toHaveCount(4);
  await expect(button(page,'Leave them')).toHaveCount(0);
  const saved=await state(page);
  expect(saved.thoughts[0]).toMatchObject({status:'open',text:'Call the library'});
  expect(saved.captures[0]).toMatchObject({status:'open',body:'Buy graph paper'});
  expect(saved.tasks.filter(task=>titles.includes(task.title))).toEqual([]);
});
