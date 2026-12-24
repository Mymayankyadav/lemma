import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {Draft} from '../../../src/actions/drafts';
import type {Waiting} from '../../../src/data/outbox';
import {Offline} from '../../../src/features/search/line/Offline';
import {Unfinished} from '../../../src/features/search/line/Unfinished';
import {draftRow,type WaitingRow} from '../../../src/features/search/line/waiting';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let host:HTMLDivElement,root:Root;
beforeEach(()=>{
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();});
const show=(node:ReactNode)=>act(()=>root.render(node));
const click=(label:string)=>act(()=>host.querySelector<HTMLButtonElement>('[aria-label="'+label+'"]')!.click());
const at=Date.parse('2026-12-23T10:12:00Z');
const draft:Draft={id:'draft',text:'A sentence with a very long second half that must be here in full',page:'/notes',
  files:['photo.jpg'],at,source:'typed'};
const pending:Waiting={kind:'task',owner:'one',operationId:'a',id:'task',expectedVersion:2,done:true,
  queuedAt:at,status:'queued'};

it('opens the exact draft with its files and lets the host implement a reversible bin separately',()=>{
  const open=vi.fn(),remove=vi.fn();
  show(<Unfinished rows={[draft]} open={open} remove={remove}/>);
  expect(host.textContent).toContain(draft.text);
  expect(host.textContent).toContain('A note, with one photo');
  click(draft.text+' A note, with one photo');
  expect(open).toHaveBeenCalledExactlyOnceWith(draft);
  expect(remove).not.toHaveBeenCalled();
  click('Throw away the note');
  expect(remove).toHaveBeenCalledExactlyOnceWith(draft.id);
});

it('keeps the words of a lost photo, uses the owner clock and names file-only drafts',()=>{
  expect(draftRow(draft,'UTC',{missing:true})).toMatchObject({
    title:draft.text,detail:'The photo is gone. The words are here.',
  });
  expect(draftRow({...draft,files:[]},'Asia/Kolkata',{kind:'task'}).detail).toBe('Something to do, from 3:42');
  expect(draftRow({...draft,text:'',files:['private/folder/lecture.pdf','notes.pdf']})).toMatchObject({
    title:'lecture.pdf and one more',detail:'You hadn’t said what for',remove:'Let go of the two files',
  });
});

it('keeps assistant drafts separate from executable rows and retained money outside the removal controls',()=>{
  const pendingDraft:WaitingRow={id:'q',title:'A question',detail:'For Claude, written at 9:20',sign:'lemma',remove:'Take it back'};
  const receipt:WaitingRow={id:'money',title:'chai 40 cash',detail:'Already on this phone',sign:'check'};
  const open=vi.fn(),remove=vi.fn();
  show(<Offline rows={[pending]} extra={[pendingDraft,receipt]} assistant="Claude" connected={false}
    remove={remove} open={open} titleFor={()=>'Call the library'} zone="UTC"/>);
  expect(host.textContent).toContain('A line for Claude waits until you open it.');
  expect(host.textContent).toContain('Written at 10:12');
  expect(host.querySelectorAll('[aria-label="Take it back"]')).toHaveLength(2);
  expect(open).not.toHaveBeenCalled();
  click('A question For Claude, written at 9:20');
  expect(open).toHaveBeenCalledExactlyOnceWith('q');
  click('Take it back');
  expect(remove).toHaveBeenCalledExactlyOnceWith('q');
  click('chai 40 cash Already on this phone');
  expect(open).toHaveBeenLastCalledWith('money');
  expect(remove).toHaveBeenCalledTimes(1);
});

it('shows no assistant promise without a connection to one and sends conflicts to the unfinished panel',()=>{
  const conflict={...pending,status:'conflict' as const,reason:'Changed'};
  show(<Offline rows={[conflict]} connected={false} remove={vi.fn()}/>);
  expect(host.textContent).not.toMatch(/line for|Waiting to go out|Changed/);
  const review=vi.fn();
  show(<Unfinished rows={[]} conflicts={[{id:'a',title:'Library',detail:'Changed',sign:'check'}]}
    review={review} open={vi.fn()} remove={vi.fn()}/>);
  expect(host.textContent).toContain('Changed');
  click('Library Changed');expect(review).toHaveBeenCalledExactlyOnceWith('a');
});
