import {afterEach,describe,expect,it,vi} from 'vitest';
import {clearIntakes,getIntake,Intake,intakeMounted,mountIntake,propose,rememberIntake,webInputs,byteLimit} from '../../../src/data/attachments/intake';
import {attachDraft,draftFor} from '../../../src/features/search/attachmentSlot';

const pdf = new File(['data'],'Text.pdf',{type:'application/pdf'});
const img = new File(['photo'],'Image.png',{type:'image/png'});
const unknown = new File(['x'],'Unknown.bin',{type:'application/octet-stream'});
afterEach(clearIntakes);

describe('OS-L94 selection lifecycle',()=>{
 it('preserves order, skips incompatible items and never reads during classification',async()=>{
  const draft=new Intake(), read=vi.fn(async()=>pdf);
  draft.add([{...webInputs([pdf])[0],read},...webInputs([img,unknown])]);
  const {items,revision}=draft.get();
  const study=propose(items,'newPath');
  expect(study.acceptedRefs).toEqual([items[0].ref]);
  expect(study.rejected.map(entry=>entry.reason)).toEqual(['PDF, TeX or Markdown only','Lemma cannot open this type']);
  expect(propose(items,'payment').acceptedRefs).toEqual(propose(items,'balance').acceptedRefs);
  expect(read).not.toHaveBeenCalled();
  const selected=await draft.resolve('newPath',revision,study.acceptedRefs);
  expect(selected).toEqual([pdf]);
  expect(draft.get().items).toEqual(items);
  expect(read).toHaveBeenCalledTimes(1);
 });
 it('cancel leaves the draft untouched, replacing and reordering revoke older previews',async()=>{
  const draft=new Intake();
  draft.add(webInputs([pdf,img]));
  const before=draft.get();
  draft.add([]);
  expect(draft.get()).toBe(before);
  draft.move(before.items[1].ref,-1);
  expect(draft.get().items[0].displayName).toBe('Image.png');
  await expect(draft.resolve('newPath',before.revision,[before.items[0].ref])).rejects.toThrow('Pick again');
  draft.add(webInputs([pdf]),before.items[1].ref);
  expect(draft.get().items[0].ref).not.toBe(before.items[1].ref);
  draft.remove(before.items[0].ref);
  expect(draft.get().items).toHaveLength(1);
 });
 it('bounds intake and marks an expired handle without losing other files',async()=>{
  const draft=new Intake();
  draft.add([{...webInputs([pdf])[0],size:byteLimit+1},{...webInputs([img])[0],read:async()=>{throw Error('lost');}},
    ...webInputs([pdf,pdf,pdf,pdf])]);
  const {items,revision,notice}=draft.get();
  expect(items).toHaveLength(5);
  expect(notice).toContain('first five');
  expect(items[0].reason).toContain('50 MB');
  await expect(draft.resolve('payment',revision,[items[1].ref])).rejects.toThrow('Pick again');
  expect(draft.get().items[1].reason).toBe('Pick again');
  expect(propose(draft.get().items,'newPath').acceptedRefs).toHaveLength(3);
 });
 it('rejects stale owners before reading and clears handles on lock',async()=>{
  let owner='one';
  const draft=new Intake(owner,()=>owner), read=vi.fn(async()=>pdf);
  rememberIntake(draft);
  draft.add([{...webInputs([pdf])[0],read}]);
  const {items,revision}=draft.get();
  owner='two';
  await expect(draft.resolve('newPath',revision,[items[0].ref])).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  expect(getIntake(draft.draftId)).not.toBe(draft);
  window.dispatchEvent(new Event('lemma:locked'));
  expect(draft.get().items).toHaveLength(0);
 });
 it('restores only the matching draft on Back without storing metadata or bytes in the snapshot',()=>{
  const draft=getIntake();
  rememberIntake(draft);
  draft.add(webInputs([pdf]));
  const snapshot=attachDraft({query:'read',activeId:null,expanded:[]},draft);
  expect(JSON.stringify(snapshot)).not.toContain('Text.pdf');
  expect(getIntake(draftFor(snapshot))).toBe(draft);
  expect(getIntake(draftFor({...snapshot}))).not.toBe(draft);
 });
 it('asks before adding a second delivery and reads one-use input only once across retries',async()=>{
  const draft=new Intake(),read=vi.fn(async()=>pdf);
  draft.receive([{...webInputs([pdf])[0],read}]);
  draft.receive(webInputs([img]));
  expect(draft.get().incoming).toBe(true);
  draft.acceptIncoming(false);
  const {revision,items}=draft.get();
  expect(items.map(item=>item.displayName)).toEqual(['Text.pdf','Image.png']);
  await draft.resolve('newPath',revision,[items[0].ref]);
  await draft.resolve('newPath',revision,[items[0].ref]);
  expect(read).toHaveBeenCalledTimes(1);
 });
});

it('mounts the existing picker and chooser, keeps two image choices equal, and restores chips on Back',async()=>{
  const {act,createElement}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {AttachmentRow}=await import('../../../src/features/attachments/AttachmentRow');
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  history.replaceState({},'','/?demo=1&flags=fileIntake,money,actionBar,universalSearch');
  const draft=getIntake(),host=document.createElement('div');
  document.body.append(host);
  const root=createRoot(host);
  const navigate=vi.fn();
  const button=(label:string)=>[...document.querySelectorAll('button')].find(b=>b.textContent===label||b.getAttribute('aria-label')===label)!;
  try {
    await act(async()=>root.render(createElement(AttachmentRow,{draft,onNavigate:navigate})));
    const picker=host.querySelector('input')!;
    Object.defineProperty(picker,'files',{value:[pdf,img]});
    await act(async()=>picker.dispatchEvent(new Event('change',{bubbles:true})));
    await act(async()=>button('Use files in…').click());
    expect(document.body.textContent).toContain('Review a payment');
    expect(document.body.textContent).toContain('Check a balance');
    expect(document.body.textContent).not.toContain('Suggested');
    await act(async()=>button('Back').click());
    expect(host.querySelectorAll('.attachment-chips li')).toHaveLength(2);
    await act(async()=>button('Remove Image.png').click());
    expect(host.querySelectorAll('.attachment-chips li')).toHaveLength(1);
    expect(host.textContent).toContain('Text.pdf');
    expect(navigate).not.toHaveBeenCalled();
  } finally {
    await act(async()=>root.unmount());host.remove();history.replaceState({},'','/');
  }
});

it('keeps a shared selection until both the editor and its parent have unmounted',async()=>{
  const draft=getIntake();
  const release=vi.fn();
  draft.add([{...webInputs([pdf])[0],release}]);
  rememberIntake(draft);
  expect(intakeMounted(draft)).toBe(false);
  const parent=mountIntake(draft),editor=mountIntake(draft);
  editor();
  expect(intakeMounted(draft)).toBe(true);
  await Promise.resolve();
  expect(getIntake(draft.draftId)).toBe(draft);
  expect(draft.current()).toBe(true);
  expect(release).not.toHaveBeenCalled();
  parent();
  expect(intakeMounted(draft)).toBe(false);
  await Promise.resolve();
  expect(release).toHaveBeenCalledOnce();
  expect(draft.current()).toBe(false);
});

it('routes one file paste only to the nested editor and honors its busy state',async()=>{
  const {act,createElement}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {AttachmentRow}=await import('../../../src/features/attachments/AttachmentRow');
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const host=document.createElement('div');
  document.body.append(host);
  const root=createRoot(host),draft=getIntake();
  function mount(disabled:boolean){
    root.render(createElement('dialog',{open:true},createElement(AttachmentRow,{draft}),
      createElement('dialog',{open:true},createElement('textarea'),createElement(AttachmentRow,{draft,disabled}))));
  }
  function paste(){
    const event=new Event('paste',{bubbles:true,cancelable:true});
    Object.defineProperty(event,'clipboardData',{value:{files:[pdf]}});
    host.querySelector('textarea')!.dispatchEvent(event);
  }
  try{
    await act(async()=>mount(false));
    await act(async()=>paste());
    expect(draft.get().items.map(item=>item.displayName)).toEqual(['Text.pdf']);
    await act(async()=>mount(true));
    await act(async()=>paste());
    expect(draft.get().items.map(item=>item.displayName)).toEqual(['Text.pdf']);
  }finally{
    await act(async()=>root.unmount());
    host.remove();
  }
});

it('keeps Quick Capture photo previews local and releases them with the selected file',async()=>{
  const {act,createElement}=await import('react');
  const {createRoot}=await import('react-dom/client');
  const {AttachmentRow}=await import('../../../src/features/attachments/AttachmentRow');
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const host=document.createElement('div');
  document.body.append(host);
  const root=createRoot(host),draft=getIntake();
  rememberIntake(draft);
  const nativeRead=vi.fn(async()=>img), release=vi.fn();
  const create=vi.fn(()=> 'blob:board-photo'),revoke=vi.fn();
  vi.stubGlobal('URL',class extends URL {
    static createObjectURL=create;
    static revokeObjectURL=revoke;
  });
  const board=new File(['photo'],'board.png',{type:'image/png'});
  try {
    draft.add([...webInputs([board]),{source:'picker',displayName:'native.png',declaredType:'image/png',
      size:img.size,read:nativeRead,release}]);
    await act(async()=>root.render(createElement(AttachmentRow,{draft})));
    expect(host.querySelector('ul[aria-label="Attached files"]')).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
    await act(async()=>root.render(createElement(AttachmentRow,{draft,quickCapture:true})));
    const list=host.querySelector('ul[aria-label="Attached"]')!;
    expect(list.textContent).toContain('board.png');
    expect(list.querySelectorAll('img')).toHaveLength(1);
    expect(create).toHaveBeenCalledExactlyOnceWith(board);
    expect(draft.get().items[0]).not.toHaveProperty('localPhoto');
    expect(JSON.stringify(draft.get())).not.toContain('blob:');
    const ref=draft.get().items[0].ref;
    await act(async()=>draft.add(webInputs([pdf]),ref));
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:board-photo');
    expect(draft.createPhotoPreview(ref)).toBeUndefined();
    expect(list.querySelector('img')).toBeNull();
    await act(async()=>draft.add(webInputs([board])));
    expect(create).toHaveBeenCalledTimes(2);
    await act(async()=>{window.dispatchEvent(new Event('lemma:locked'));});
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(host.querySelector('img')).toBeNull();
    expect(nativeRead).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledExactlyOnceWith(false);
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
    host.remove();
  }
});
