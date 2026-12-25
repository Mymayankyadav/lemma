import {afterEach,describe,expect,it,vi} from 'vitest';
import {clearIntakes,getIntake,incomingIntake,Intake,intakeMounted,mountIntake,pinIntakes,propose,rememberIntake,webInputs,byteLimit} from '../../../src/data/attachments/intake';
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

it('drops the files on a later change of account, also where the owner name stays the same',async()=>{
  const {publishAuth}=await import('../../../src/data/authBoundary');
  history.replaceState({},'','/?demo=1');
  try {
    publishAuth({id:'owner-a'});
    const draft=getIntake();
    draft.add(webInputs([pdf]));rememberIntake(draft);
    publishAuth({id:'owner-b'});
    expect(draft.get().items).toEqual([]);expect(draft.current()).toBe(false);
  } finally {publishAuth(null);history.replaceState({},'','/');}
});

it('makes room for a new selection without dropping it or the files of an unsaved draft',()=>{
  const add=()=>{const draft=new Intake();draft.add(webInputs([pdf]));rememberIntake(draft);return draft;};
  const plain=add(),unsaved=Array.from({length:9},add);
  try {
    pinIntakes(unsaved);
    const first=add();
    expect(plain.current()).toBe(false);
    pinIntakes([...unsaved,first]);
    const next=add();
    expect([...unsaved,first,next].every(draft=>draft.current())).toBe(true);
  } finally {pinIntakes([]);}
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

/** Leave the app and come back after a while, as Android and Chrome report it. */
async function away(seconds:number) {
  const {act}=await import('react');
  const now=Date.now(),clock=vi.spyOn(Date,'now');
  const show=(value:'hidden'|'visible')=>{
    Object.defineProperty(document,'visibilityState',{value,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  };
  try {
    await act(async()=>show('hidden'));
    clock.mockReturnValue(now+seconds*1000);
    await act(async()=>show('visible'));
  } finally {clock.mockRestore();Reflect.deleteProperty(document,'visibilityState');}
}
describe('OS-L94 Quick capture with file intake on',()=>{
  const mounted:(()=>Promise<void>)[]=[];
  afterEach(async()=>{for(const close of mounted.splice(0))await close();});
  async function open(url:string,mode:'demo'|'live'='demo') {
    const {act,createElement}=await import('react');
    const {createRoot}=await import('react-dom/client');
    const {QueryClient,QueryClientProvider}=await import('@tanstack/react-query');
    const {default:LazyOverlay}=await import('../../../src/app/v7/LazyOverlay');
    const {default:QuickCaptureSheet}=await import('../../../src/app/v7/QuickCaptureSheet');
    const {createDemoQuickCaptureApi}=await import('../../../src/data/quick-captures/demo');
    const {setQuickCaptureApiForTests}=await import('../../../src/data/quick-captures');
    const {publishAuth}=await import('../../../src/data/authBoundary');
    Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
    history.replaceState({},'',url);sessionStorage.clear();publishAuth({id:'capture-owner'});
    const api={...createDemoQuickCaptureApi(),mode};
    setQuickCaptureApiForTests(api);
    const save=vi.spyOn(api,'save'),onClose=vi.fn();
    const host=document.createElement('div');document.body.append(host);
    const root=createRoot(host),client=new QueryClient();
    const source={read:async()=>({default:QuickCaptureSheet}),peek:()=>({default:QuickCaptureSheet})},bodyProps={onClose};
    await act(async()=>root.render(createElement(QueryClientProvider,{client},
      createElement(LazyOverlay<{onClose:()=>void}>,{title:'Quick capture',source,bodyProps,onClose}))));
    mounted.push(async()=>{
      await act(async()=>root.unmount());host.remove();client.clear();setQuickCaptureApiForTests(null);
      localStorage.clear();sessionStorage.clear();history.replaceState({},'','/');publishAuth(null);
    });
    const text=()=>document.body.textContent??'';
    const button=(label:string)=>[...document.querySelectorAll('button')].find(b=>b.textContent===label||b.getAttribute('aria-label')===label)!;
    return {save,onClose,text,button,
      async type(value:string) {
        const field=document.querySelector<HTMLTextAreaElement>('textarea')!;
        await act(async()=>{
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field,value);
          field.dispatchEvent(new Event('input',{bubbles:true}));
        });
      },
      body:()=>document.querySelector<HTMLTextAreaElement>('textarea')!.value,
      async pick(label:string,files:File[]) {
        const input=document.querySelector<HTMLInputElement>('input[aria-label="'+label+'"]')!;
        Object.defineProperty(input,'files',{value:files,configurable:true});
        await act(async()=>{input.dispatchEvent(new Event('change',{bubbles:true}));});
      },
      async tap(label:string) {await act(async()=>button(label).click());},
    };
  }
  const demo='/?demo=1&flags=fileIntake,money';

  it('keeps the photo and the text after two minutes in another app when no lock is set',async()=>{
    const sheet=await open(demo);
    await sheet.type('board');
    await sheet.pick('Choose photos',[new File(['photo'],'board.png',{type:'image/png'})]);
    await away(130);
    expect(sheet.text()).toContain('board.png');
    await sheet.tap('Save');
    expect(sheet.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({body:'board',
      files:[expect.objectContaining({name:'board.png'})]}));
  });
  it('drops the files with a reason when the Money lock the owner set engages, and keeps the text',async()=>{
    const {setMoneyWebPin}=await import('../../../src/features/money/appLock');
    const sheet=await open('/?demo=0&flags=fileIntake,money','live');
    expect(await setMoneyWebPin('482916')).toBe(true);
    await sheet.type('board');
    await sheet.pick('Choose photos',[new File(['photo'],'board.png',{type:'image/png'})]);
    await away(60);
    expect(sheet.text()).toContain('board.png');
    await away(130);
    expect(sheet.text()).not.toContain('board.png');
    expect(sheet.text()).toContain('Pick again');
    expect(sheet.body()).toBe('board');
    await sheet.pick('Choose photos',[new File(['photo'],'second.png',{type:'image/png'})]);
    expect(sheet.text()).not.toContain('Pick again');
    expect(sheet.text()).toContain('second.png');
  });
  it('saves every kind of file the regular Quick capture picker takes, up to ten',async()=>{
    const sheet=await open(demo);
    const names=['letter.docx','notes.txt','photo.heic','memo.m4a','data.zip'];
    const types=['application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain','image/heic','audio/mp4','application/zip'];
    await sheet.pick('Choose files',names.map((name,index)=>new File(['bytes'],name,{type:types[index]})));
    await sheet.pick('Choose photos',['a.png','b.png','c.png'].map(name=>new File(['photo'],name,{type:'image/png'})));
    expect(sheet.text()).not.toContain('Lemma cannot open this type');
    expect(sheet.button('Save').disabled).toBe(false);
    await sheet.tap('Save');
    expect(sheet.save.mock.calls[0][0].files.map(file=>file.name)).toEqual([...names,'a.png','b.png','c.png']);
    expect(sheet.onClose).toHaveBeenCalledOnce();
  });
  it('marks one refused file on its own chip and still saves the text and the other files',async()=>{
    const sheet=await open(demo);
    const large=new File(['x'],'video.mov',{type:'video/quicktime'});
    Object.defineProperty(large,'size',{value:26*1024*1024});
    await sheet.type('keep this');
    await sheet.pick('Choose files',[large,new File(['bytes'],'notes.txt',{type:'text/plain'})]);
    const chip=[...document.querySelectorAll('.attachment-chips li')].find(row=>row.textContent?.includes('video.mov'))!;
    expect(chip.textContent).toContain('Quick capture accepts up to 25 MB per file');
    await sheet.tap('Save');
    expect(sheet.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({body:'keep this',
      files:[expect.objectContaining({name:'notes.txt'})]}));
    const {clearToasts}=await import('../../../src/ui/Toast');
    expect(sheet.onClose).toHaveBeenCalledOnce();
    clearToasts();
  });
  const photos=(count:number,prefix='photo')=>Array.from({length:count},(_,index)=>new File(['photo'],prefix+'-'+(index+1)+'.png',{type:'image/png'}));
  const attached=()=>[...document.querySelectorAll('.attachment-chips li>span:first-of-type>span:first-child')].map(name=>name.textContent);
  it('keeps up to ten files from Attach files and from a paste',async()=>{
    const {act}=await import('react');
    const sheet=await open(demo);
    await sheet.pick('Choose attachments',photos(7));
    expect(attached()).toHaveLength(7);
    const paste=new Event('paste',{bubbles:true,cancelable:true});
    Object.defineProperty(paste,'clipboardData',{value:{files:photos(4,'pasted')}});
    await act(async()=>{document.querySelector('textarea')!.dispatchEvent(paste);});
    expect(attached()).toHaveLength(10);
    expect(sheet.text()).toContain('A quick capture keeps up to 10 photos or files.');
    await sheet.tap('Save');
    expect(sheet.save.mock.calls[0][0].files).toHaveLength(10);
  });
  it('changes, adds and accepts files from Android by the same limit of ten',async()=>{
    const {act}=await import('react');
    const {stageNative}=await import('../../../src/data/attachments/android');
    const sheet=await open(demo),native={shareAck:vi.fn(async()=>{})};
    let delivery=0;
    const deliver=(count:number,{picker=false,replace,dropped,size=2048}:{picker?:boolean;replace?:string;dropped?:number;size?:number}={})=>act(async()=>{
      const id='quick-'+(++delivery);
      stageNative(incomingIntake(),{kind:'file',id,droppedCount:dropped,references:Array.from({length:count},(_,index)=>({
        transientRef:id+'-'+index,displayName:id+'-'+(index+1)+'.jpg',declaredType:'image/jpeg',size,source:picker?'picker' as const:'share' as const,accessState:'ready' as const,
      }))},native,'fixture',()=>true,picker,replace);
    });
    const first=()=>incomingIntake().get().items[0].ref;
    await sheet.pick('Choose photos',photos(6));
    await deliver(1,{picker:true});
    await deliver(1);
    await sheet.tap('Add to this draft');
    await sheet.tap('Back');
    expect(attached()).toEqual([...photos(6).map(file=>file.name),'quick-1-1.jpg','quick-2-1.jpg']);
    await deliver(1,{picker:true,replace:first()});
    expect(attached()).toHaveLength(8);
    expect(attached()[0]).toBe('quick-3-1.jpg');
    // A replacement that cannot be used leaves the photo it would replace.
    await deliver(1,{picker:true,replace:first(),size:byteLimit+1});
    expect(attached()).toHaveLength(8);
    expect(attached()[0]).toBe('quick-3-1.jpg');
    expect(sheet.text()).toContain('quick-4-1.jpg · Too large (over 50 MB)');
    expect(sheet.text()).not.toContain('Only the first five files were kept.');
    await deliver(5,{picker:true,dropped:2});
    expect(attached()).toHaveLength(10);
    expect(sheet.text()).toContain('A quick capture keeps up to 10 photos or files.');
    await deliver(1,{picker:true,replace:first()});
    expect(attached()).toHaveLength(10);
    expect(attached()[0]).toBe('quick-6-1.jpg');
  });
  it('says that Android adds five files at a time while there is room for more',()=>{
    const draft=new Intake();
    draft.limit=10;
    draft.add(webInputs(photos(8)));
    draft.reportDropped(2);
    expect(draft.get().notice).toBe('Only five files can be added at a time.');
  });
  it('keeps the share rules for the other destinations',()=>{
    const draft=new Intake();
    draft.add(webInputs([unknown,...Array.from({length:7},(_,index)=>new File(['data'],index+'.pdf',{type:'application/pdf'}))]),undefined,10);
    const {acceptedRefs,rejected}=propose(draft.get().items,'newPath');
    expect(acceptedRefs).toHaveLength(5);
    expect(rejected.map(entry=>entry.reason)).toEqual(['Lemma cannot open this type','Choose up to five files','Choose up to five files']);
    expect(propose(draft.get().items,'capture').acceptedRefs).toHaveLength(8);
  });
  it('keeps the selection in a page the browser holds for Back and drops it when the page ends',()=>{
    const draft=getIntake();
    rememberIntake(draft);draft.add(webInputs([pdf]));
    window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
    expect(draft.get().items).toHaveLength(1);
    window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false}));
    expect(draft.get().items).toHaveLength(0);
  });
});
