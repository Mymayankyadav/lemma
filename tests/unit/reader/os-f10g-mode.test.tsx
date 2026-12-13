import {act,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {ReaderModeButton} from '../../../src/features/reader/read/ReaderModeButton';

let host:HTMLDivElement,root:ReturnType<typeof createRoot>;
beforeEach(()=>{vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
it('names the current reading mode, lists all choices in a sheet, then closes and updates',async()=>{
 const changed=vi.fn();
 function Harness(){
  const [value,setValue]=useState('explained'),[open,setOpen]=useState(false);
  return <ReaderModeButton value={value} open={open} onOpen={setOpen} onChange={next=>{changed(next);setValue(next);}}
   options={[{value:'original',label:'Original'},{value:'explained',label:'Explained'},{value:'crash',label:'Crash plan'}]}/>;
 }
 await act(async()=>root.render(<Harness/>));
 const trigger=()=>host.querySelector<HTMLButtonElement>('[data-reader-mode-button]')!;
 expect(trigger().textContent).toBe('Explained');
 expect(document.querySelector('dialog[open]')).toBeNull();
 await act(async()=>trigger().click());
 const choices=[...document.querySelectorAll<HTMLButtonElement>('[aria-label="Reading modes"] button')];
 expect(choices.map(button=>button.textContent)).toEqual(['Original','Explained','Crash plan']);
 expect(choices[1].getAttribute('aria-pressed')).toBe('true');
 await act(async()=>choices[2].click());
 expect(changed).toHaveBeenCalledWith('crash');
 expect(document.querySelector('dialog[open]')).toBeNull();
 expect(trigger().textContent).toBe('Crash plan');
});
