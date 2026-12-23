import {webcrypto} from 'node:crypto';
import {act,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {supportedExamples} from '../../../src/actions/examples';
import {known} from '../actions/lines';
import {ExamplesPage} from '../../../src/features/search/line/Understands';
import {drafts,deviceDrafts,type Draft} from '../../../src/actions/drafts';
import {blank,type BarText} from '../../../src/app/line/barText';
import {useDoneCard} from '../../../src/app/line/doneCard';
import {deviceLines} from '../../../src/data/line/lines';
import {clearIntakes,Intake,rememberIntake,webInputs} from '../../../src/data/attachments/intake';
import {filesFor} from '../../../src/features/search/line/left';
import {LineBar} from '../../../src/features/search/line/useBar';
import {draftRow} from '../../../src/features/search/line/waiting';

type Storage=NonNullable<Parameters<typeof deviceLines>[0]>;
type Box=NonNullable<Awaited<ReturnType<Storage['get']>>>;
const at=Date.UTC(2026,11,23,10,12);
const line=(id:string):Draft=>({id,page:'/notes',text:'remember '+id,source:'typed',at});
beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto);
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  history.replaceState({},'','/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook');
});
afterEach(()=>{
  clearIntakes();
  history.replaceState({},'','/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('brings back three lines after restart, omits Private, and signing out erases this session',async()=>{
  const saved=new Map<string,Box>();
  const storage:Storage={async get(id){return saved.get(id);},
    async replace(id,data){if(data)saved.set(id,data);else saved.delete(id);}};
  let owner:string|null='first';
  const book=()=>deviceLines(storage,()=>owner,()=>at,'drafts:');
  const start=()=>deviceDrafts(book());
  const first=start();
  for(const id of ['one','two','three'])await first.save(line(id));
  await first.save(line('secret'),true);
  expect((await start().list()).map(row=>row.text)).toEqual(['remember three','remember two','remember one']);
  owner='second';expect(await start().list()).toEqual([]);
  owner=null;await book().clear('first');
  expect(saved.size).toBe(0);
  owner='first';expect(await start().list()).toEqual([]);
});

it('keeps a local selection until revoked and never substitutes another incoming file',()=>{
  const photo=new File(['a'],'proof.jpg',{type:'image/jpeg'});
  const intake=new Intake();
  intake.add(webInputs([photo],'picker'));
  rememberIntake(intake);
  const kept={...line('photo'),files:[photo.name],intakeId:intake.draftId};
  expect(filesFor(kept)).toBe(intake);
  clearIntakes();
  const other=new Intake();
  other.add(webInputs([photo],'picker'));
  rememberIntake(other);
  expect(filesFor(kept)).toBeUndefined();
  expect(draftRow(kept,'UTC',{missing:!filesFor(kept)})).toMatchObject({
    title:'remember photo',detail:'The photo is gone. The words are here.',
  });
  expect(JSON.stringify(kept)).not.toContain(other.draftId);
});

function ui() {
  const host=document.body.appendChild(document.createElement('div'));
  const root=createRoot(host);
  const client=new QueryClient({defaultOptions:{queries:{enabled:false,retry:false,gcTime:Infinity}}});
  const ask=vi.fn();
  let rows:Awaited<ReturnType<typeof drafts.list>>=[{...line('photo'),files:['proof.jpg'],parts:[]}];
  vi.spyOn(drafts,'list').mockImplementation(async()=>rows);
  vi.spyOn(drafts,'save').mockImplementation(async row=>{rows=[{...row,parts:[]},...rows.filter(item=>item.id!==row.id)];});
  vi.spyOn(drafts,'forget').mockImplementation(async id=>{rows=rows.filter(item=>item.id!==id);});
  function Bar({start,privatePage}:{start:string;privatePage:boolean}){
    const [value,update]=useState<BarText>({...blank,text:start,touched:!!start,open:true});
    const card=useDoneCard();
    return <LineBar value={value} update={update} page="/" ask={ask}
      frame={{tone:privatePage?'private':undefined,onMark:ask,connected:'claude',card,onUndo:card?.undo}}/>;
  }
  const show=async(start='',privatePage=false)=>act(async()=>root.render(<QueryClientProvider client={client}>
    <MemoryRouter><Bar start={start} privatePage={privatePage}/></MemoryRouter></QueryClientProvider>));
  const click=async(words:string)=>act(async()=>{
    const button=[...host.querySelectorAll('button')].find(el=>el.textContent?.includes(words)||el.getAttribute('aria-label')===words);
    expect(button,words).toBeTruthy();
    button!.click();await vi.dynamicImportSettled();
  });
  const close=()=>{act(()=>root.unmount());host.remove();client.clear();};
  return {host,ask,show,click,close,rows:()=>rows};
}

it('opens the whole list, removes an unfinished draft and puts it back once with Undo',async()=>{
  const bar=ui();
  try{
    await bar.show();
    await bar.click('A line you left unfinished');
    expect(bar.host.textContent).toContain('The photo is gone. The words are here.');
    await bar.click('Throw away the note');
    expect(bar.rows()).toHaveLength(0);
    await bar.click('Undo');
    expect(bar.rows()).toHaveLength(1);
    expect(bar.rows()[0].files).toEqual(['proof.jpg']);
  }finally{bar.close();}
});

it('never restores or saves the text of the Private field',async()=>{
  const bar=ui();
  try{
    await bar.show('the subject',true);
    expect(drafts.list).not.toHaveBeenCalled();
    expect(drafts.save).not.toHaveBeenCalled();
  }finally{bar.close();}
});

it('leaves an offline assistant request for an explicit return without contacting an assistant',async()=>{
  vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
  const bar=ui();
  try{
    await bar.show('how to compare two covers');
    await bar.click('Ask Claude');
    expect(bar.ask).not.toHaveBeenCalled();
    expect(bar.rows()[0]).toMatchObject({text:'how to compare two covers',assistant:'Claude',kept:true});
  }finally{bar.close();}
});

it('expands each group into individual lines, all of which the local reader understands',async()=>{
  const input={known,clock:at,zone:'Asia/Kolkata',source:'shared' as const,page:'/?view=understands'};
  const groups=supportedExamples(input);
  expect(groups.map(group=>group.title)).toEqual(['Money','Time','Things to do','Learning','Web','Lemma','Several at once']);
  const write=vi.fn();
  const host=document.body.appendChild(document.createElement('div'));
  const root=createRoot(host);
  try{
    act(()=>root.render(<ExamplesPage groups={groups} close={()=>{}} write={write}/>));
    for(const group of groups){
      act(()=>host.querySelector<HTMLButtonElement>('[aria-label^="'+group.title+' "]')!.click());
      const buttons=[...host.querySelectorAll<HTMLButtonElement>('.ln-example-one')];
      expect(buttons.map(el=>el.textContent)).toEqual(group.lines);
      for(const button of buttons){
        act(()=>button.click());
        const line=button.textContent!;
        expect(write).toHaveBeenLastCalledWith(line);
        const parsed=read(line,input);
        expect(parsed.parts.length).toBeGreaterThanOrEqual(group.title==='Several at once'?2:1);
        expect(parsed.rest.trim()).toBe('');
      }
    }
    for(const money of [{enabled:false,locked:false},{enabled:true,locked:true}]){
      const hidden=supportedExamples({...input,known:{...known,money}});
      expect(hidden.some(row=>row.title==='Money'||row.lines.includes('/life/money'))).toBe(false);
    }
  }finally{act(()=>root.unmount());host.remove();}
});

it('retains a whole timed series reading and never drops the hour on Enter',async()=>{
  const {preview}=await import('../../../src/features/search/line/readingWords');
  const {mayEnter}=await import('../../../src/actions/run');
  const input={known,clock:at,zone:'Asia/Kolkata',source:'typed' as const,page:'/'};
  const text='every Sunday, call home at 4';
  const timed=read(text,input);
  const state=preview(timed,input);
  expect(state.rows[0].title).toBe(text);
  expect(state.rows[0].detail).toContain('I can’t keep the time yet.');
  expect(state.disabled).toBe(true);
  expect(mayEnter(timed)).toBe(false);
  expect(state.canEnter).toBe(false);
  expect(preview(read('every Sunday, call home',input),input).canEnter).toBe(true);
});

it('disables Enter and asks about a change without a receipt on this device',async()=>{
  const {preview}=await import('../../../src/features/search/line/readingWords');
  const change={id:1,title:'Topology seminar moved',at:new Date(at).toISOString(),onDevice:false};
  const input={known:{...known,lastChange:change},clock:at,zone:'UTC',source:'typed' as const,page:'/'};
  const remote=preview(read('undo that',input),input);
  expect(remote.canEnter).toBe(false);
  expect(remote.rows[0].detail).toContain('Take it back?');
  const local={...input,known:{...known,lastChange:{...change,onDevice:true}}};
  expect(preview(read('undo that',local),local).canEnter).toBe(true);
});

it('keeps plain notebook prose as a thought without taking over a recognized action',async()=>{
  const {readForBar}=await import('../../../src/features/search/line/readingWords');
  const input={known,clock:at,zone:'Asia/Kolkata',source:'typed' as const,page:'/more/notebook?q=proof'};
  expect(readForBar('A proof can use fewer words',input).parts[0]).toMatchObject({
    action:'thought',values:{text:'A proof can use fewer words'},
  });
  expect(readForBar('25 min',input).parts[0].action).toBe('timerStart');
  expect(readForBar('find in notes: proof',input).parts[0].action).toBe('searchLemma');
  expect(readForBar('A proof can use fewer words',{...input,page:'/'}).parts).toEqual([]);
});

it('only offers local note search for the explicit notes prefix',async()=>{
  const bar=ui();
  try{
    await bar.show('find in notes: proof & topology');
    expect(bar.host.textContent).toContain('Search notes');
    expect(bar.host.textContent).toContain('proof & topology');
    expect(bar.host.textContent).not.toContain('Search the web');
    expect(bar.host.textContent).not.toContain('Ask Claude');
    await bar.click('Find');
    expect(bar.ask).not.toHaveBeenCalled();
  }finally{bar.close();}
});

it('reads a debt for a new person and shows the old and reported amount before a balance change',async()=>{
  const {preview}=await import('../../../src/features/search/line/readingWords');
  const accounts=[{id:'bank1',version:3,kind:'bank',label:'Bank',balanceMinor:115000}];
  const input={clock:at,page:'/',source:'typed' as const,zone:'UTC',known:{...known,accounts}};
  const debt=preview(read('arjun owes 400',input),input);
  expect(debt.rows[0]).toMatchObject({title:'Arjun owes you ₹400',detail:'Owed to me'});
  const text='bank has 22,720';
  const bank=preview(read(text,input),input);
  expect(bank.rows[0].title).toBe('Bank · ₹1,150 to ₹22,720');
  expect(bank.rows[0].detail).toContain('This can’t be undone.');
  expect(bank.canEnter).toBe(false);
  const hidden={...input,known:{accounts,money:{enabled:true,locked:false,hidden:true}}};
  const masked=preview(read(text,hidden),hidden);
  expect(masked.rows[0].title).not.toMatch(/\d/);
  expect(masked.disabled).toBe(true);
});
