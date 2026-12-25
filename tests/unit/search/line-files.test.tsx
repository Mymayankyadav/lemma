import {act,useState} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {LineBar} from '../../../src/features/search/line/useBar';
import {blank} from '../../../src/app/line/barText';
import {drafts} from '../../../src/actions/drafts';
import {publishAuth} from '../../../src/data/authBoundary';
import {Intake,byteLimit,clearIntakes,rememberIntake,webInputs} from '../../../src/data/attachments/intake';
import {addLocal,addPicked,localSource} from '../../../src/data/attachments/lineFiles';
import {fileChoices,intendedUse,problems} from '../../../src/features/search/line/fileRows';
import {FileReasons} from '../../../src/features/search/line/FilesNeedYou';
import {releaseFiles} from '../../../src/features/search/line/fileWork';
import {clearLinePhoto,stageTutorPhoto,takeLinePhoto} from '../../../src/features/tutor/linePhoto';

const enabled='/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook,fileIntake,reader,money,tutorScratch,tutorThreads';
const access={reader:true,tutor:true,money:true,camera:false,investment:true,workflows:false};
const pdf=()=>new File(['%PDF-1.4'],'class.pdf',{type:'application/pdf'});
const photo=()=>new File(['data'],'work.jpg',{type:'image/jpeg'});
const statement=()=>new File(['date,amount'],'bank.csv',{type:'text/csv'});
const big=()=>Object.defineProperty(pdf(),'size',{value:byteLimit+1}) as File;
const draftOf=(...files:File[])=>{const draft=new Intake();addLocal(draft,files);return draft;};
let host:HTMLElement,root:Root,client:QueryClient;
const ask=vi.fn();
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  history.replaceState({},'',enabled);
  host=document.body.appendChild(document.createElement('div'));
  root=createRoot(host);
  client=new QueryClient({defaultOptions:{queries:{retry:false,enabled:false,gcTime:Infinity}}});
  vi.spyOn(drafts,'list').mockResolvedValue([]);
  vi.spyOn(drafts,'save').mockResolvedValue(undefined);
  vi.spyOn(drafts,'forget').mockResolvedValue(undefined);
  ask.mockReset();
});
afterEach(()=>{
  act(()=>root.unmount());host.remove();client.clear();
  clearIntakes();clearLinePhoto();releaseFiles();
  vi.restoreAllMocks();vi.useRealTimers();
  localStorage.clear();sessionStorage.clear();history.replaceState({},'','/');
});
it('limits destinations to proposals on the selected items and available features',()=>{
  const book=draftOf(pdf()),picture=draftOf(photo());
  const choices=fileChoices(book.get().items,access,true);
  expect(choices.map(c=>c.id)).toContain('library');
  expect(intendedUse('put it in the library',choices)).toBe('library');
  expect(intendedUse('proof of compactness',choices)).toBe('capture');
  expect(fileChoices(book.get().items,{...access,reader:false}).map(c=>c.id)).not.toContain('library');
  const images=fileChoices(picture.get().items,access).map(c=>c.id);
  expect(images).not.toContain('library');
  expect(images).not.toContain('newPath');
  expect(images).toContain('tutor');
  expect(fileChoices(draftOf(statement()).get().items,{...access,money:false},true).map(c=>c.id))
    .not.toContain('bankImport');
});
it('takes five files at most, releases the sixth unopened and records the reason',()=>{
  const draft=new Intake(),read=vi.fn(),release=vi.fn();
  const inputs=webInputs([pdf(),photo(),pdf(),pdf(),pdf(),photo()]);
  draft.add([...inputs.slice(0,5),{...inputs[5],read,release}]);
  expect(draft.get().items).toHaveLength(5);
  expect(release).toHaveBeenCalledWith(false);
  expect(read).not.toHaveBeenCalled();
  expect(problems(draft.get().items,draft.get().notice).map(p=>p.kind)).toEqual(['sixth']);
});
it('resolves exactly one permitted resource without widening the whole-selection API',async()=>{
  const draft=new Intake(),first=pdf(),other=vi.fn(async()=>pdf());
  const inputs=webInputs([first,pdf(),photo()]);
  draft.add([inputs[0],{...inputs[1],read:other},inputs[2]]);
  const {items,revision}=draft.get();
  await expect(draft.resolve('newPath',revision,[items[0].ref])).rejects.toThrow();
  await expect(draft.resolveOne('newPath',revision,items[2].ref)).rejects.toThrow();
  await expect(draft.resolveOne('newPath',revision,items[0].ref)).resolves.toBe(first);
  draft.remove(items[0].ref);
  await expect(draft.resolveOne('newPath',revision,items[1].ref)).rejects.toThrow();
  expect(other).not.toHaveBeenCalled();
});
it('retains only explicitly chosen local large PDFs for replacement, never native or pasted permissions',async()=>{
  const draft=new Intake(),local=big(),read=vi.fn(),release=vi.fn();
  draft.add([{...webInputs([big()])[0],read,release},...webInputs([big()],'paste')]);
  addLocal(draft,[local]);
  const {items,revision}=draft.get();
  expect(items.map(i=>localSource(draft,i.ref))).toEqual([undefined,undefined,local]);
  expect(release).toHaveBeenCalledWith(false);
  expect(read).not.toHaveBeenCalled();
  await expect(draft.resolveOne('newPath',revision,items[2].ref)).rejects.toThrow();
  const replacement=pdf();
  addLocal(draft,[replacement],items[2].ref);
  expect(localSource(draft,items[2].ref)).toBeUndefined();
  await expect(draft.resolveOne('newPath',draft.get().revision,draft.get().items[2].ref)).resolves.toBe(replacement);
});
it('drops statements and large PDF sources on lock and all remaining selections on sign-out',async()=>{
  const draft=draftOf(statement(),big());
  rememberIntake(draft);
  const {items,revision}=draft.get();
  window.dispatchEvent(new Event('lemma:locked'));
  expect(draft.get().items).toEqual([]);
  expect(localSource(draft,items[1].ref)).toBeUndefined();
  await expect(draft.resolveOne('bankImport',revision,items[0].ref)).rejects.toThrow();
  publishAuth({id:'known'});
  const second=draftOf(pdf());
  rememberIntake(second);
  publishAuth(null);
  expect(second.current()).toBe(false);
  expect(second.get().items).toEqual([]);
});
it('shows all six reasons, resumes with the next kept page once and refuses stale revisions',async()=>{
  const draft=new Intake(),resume=vi.fn();
  draft.add([...webInputs([big(),pdf()]),{...webInputs([pdf()])[0],reason:'Expired',source:'share'},
    ...webInputs([photo(),new File(['?'],'my.xyz'),pdf()])]);
  const ref=draft.get().items[1].ref;
  draft.pausePages(ref,draft.get().revision,{kept:40,count:62,resume});
  const {items,notice,revision}=draft.get();
  const rows=problems(items,notice,true,draft.pausedPages());
  const noop=()=>{};
  await act(async()=>root.render(<MemoryRouter><FileReasons rows={rows} good={0}
    close={noop} leave={noop} go={noop} act={row=>draft.resumePages(row.ref,revision)}/></MemoryRouter>));
  expect(rows.map(r=>r.kind)).toEqual(['pages','stopped','expired','picture','unknown','sixth']);
  const buttons=[...host.querySelectorAll('section button')];
  expect(buttons.map(b=>b.textContent)).toEqual(['Pick pages','Go on','Pick again','Show it','Keep it as a note','Wait for its turn']);
  expect(host.textContent).toContain('Stopped at 40 of 62 pages');
  draft.resumePages(ref,revision-1);
  expect(resume).not.toHaveBeenCalled();
  act(()=>{(buttons[1] as HTMLButtonElement).click();(buttons[1] as HTMLButtonElement).click();});
  expect(resume).toHaveBeenCalledExactlyOnceWith(41);
  draft.pausePages(ref,draft.get().revision,{kept:41,count:62,resume});
  draft.lock();
  draft.resumePages(ref,draft.get().revision);
  expect(resume).toHaveBeenCalledOnce();
});
it('hands a photo to one local Tutor editor once with no file data in navigation state',async()=>{
  const image=photo(),draft=draftOf(image);
  const {to,state}=await stageTutorPhoto(draft,draft.get().revision,draft.get().items[0].ref,'analysis','a1');
  expect(to).toBe('/p/analysis/cp/a1/tutor');
  expect(Object.keys(state)).toEqual(['linePhoto']);
  expect(JSON.stringify(state)).not.toContain(image.name);
  expect(takeLinePhoto(state,to)).toBe(image);
  expect(takeLinePhoto(state,to)).toBeUndefined();
});
it.each(['expired','removed','cancelled','other step','new owner','disabled'])('does not deliver an invalid photo after %s',async reason=>{
  vi.useFakeTimers();
  const draft=draftOf(photo());
  const {to,state}=await stageTutorPhoto(draft,draft.get().revision,draft.get().items[0].ref,'analysis','a1');
  if (reason==='expired') vi.advanceTimersByTime(60_001);
  if (reason==='removed') draft.remove(draft.get().items[0].ref);
  if (reason==='cancelled') clearLinePhoto();
  if (reason==='other step') expect(takeLinePhoto(state,'/p/analysis/cp/a2/tutor')).toBeUndefined();
  if (reason==='new owner') history.replaceState({},'',enabled.replace('first-use','1'));
  if (reason==='disabled') history.replaceState({},'',enabled+',-tutorScratch');
  expect(takeLinePhoto(state,to)).toBeUndefined();
});
it('rejects a delayed picker from another owner before adding any file',async()=>{
  const draft=new Intake();
  await expect(addPicked('another session',[pdf()],draft)).resolves.toBeUndefined();
  expect(draft.get().items).toEqual([]);
});
function View() {
  const [value,update]=useState({...blank,text:'my notes',open:true,touched:true});
  return <LineBar page="/" frame={{onMark:ask}} ask={ask} value={value} update={update}/>;
}
it('opens the same bar on paste, then keeps the typed words after removing the last file',async()=>{
  await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter><View/></MemoryRouter></QueryClientProvider>));
  const field=()=>host.querySelector('textarea')!;
  const event=Object.assign(new Event('paste',{bubbles:true,cancelable:true}),{clipboardData:{files:[pdf()]}});
  await act(async()=>{field().dispatchEvent(event);});
  expect(event.defaultPrevented).toBe(true);
  expect(host.querySelector('.ln-files')?.textContent).toContain('class.pdf');
  expect(host.querySelector('button[aria-label="Put them in the library"]')).toBeTruthy();
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Take class.pdf out"]')!.click());
  expect(field().value).toBe('my notes');
  expect(ask).not.toHaveBeenCalled();
});
