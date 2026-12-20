import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect,test,vi} from 'vitest';
import {WhatItSaw,browserDetailTitle} from '../../../src/features/security/WhatItSaw';

const owner='90000000-0000-4000-8000-000000000001';
const path='browser-screens/'+owner+'/90000000-0000-4000-8000-000000000002/90000000-0000-4000-8000-000000000003.jpg';
const {rpc,sign,look} = vi.hoisted(()=>({rpc:vi.fn(),sign:vi.fn(),look:vi.fn()}));
vi.mock('../../../src/features/security/data',()=>({securityRpc:rpc}));
vi.mock('../../../src/flags',()=>({isFlagOn:look}));
vi.mock('../../../src/data/authBoundary',()=>({authOwner:()=>owner,authGeneration:()=>1}));
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({storage:{from:(bucket:string)=>{
  expect(bucket).toBe('owner-captures');
  return {createSignedUrl:sign};
}}})}));

test('v3 audit labels describe exact actions without exposing typed text',()=>{
  const title=(kind:string,detail:Record<string,unknown>)=>browserDetailTitle({id:'receipt',kind,detail});
  expect(title('tap',{x:210,y:488})).toBe('Tapped on the page at 210, 488');
  expect(title('key',{key:'Enter'})).toBe('Pressed Enter');
  expect(title('go',{url:'https://site.example'})).toBe('Opened site.example');
  expect(title('go',{url:'http://site.example:8080'})).toBe('Opened site.example:8080');
  expect(title('tab_open',{url:'http://site.example'})).toBe('Opened site.example in a new tab');
  expect(title('tap',{x:210,y:488,count:2})).toBe('Tapped twice on the page at 210, 488');
  expect(title('key',{key:'Tab',repeat:3})).toBe('Pressed Tab 3 times');
  expect(title('tab_switch',{tab:'t3'})).toBe('Switched to tab t3');
  expect(title('tab_close',{tab:'t1'})).toBe('Closed tab t1');
  expect(title('wait',{ms:800})).toBe('Waited 800 ms');
  for (const url of ['http://person@site.example','https://site.example/path','https://site.example?q=a',
    'https://site.example#private','file:///a','malformed']) {
    expect(title('go',{url})).toBe('Opened a page');
  }
  expect(title('type_focused',{text:'secret fixture'})).toBe('Entered text in the focused field');
  expect(title('key',{key:'secret fixture'})).toBe('Pressed a key');
});

for (const v12 of [false,true]) test('screenshot receipt opens its owner-signed image (v12='+v12+')',async()=>{
  look.mockImplementation(()=>v12);
  const id='90000000-0000-4000-8000-000000000004';
  rpc.mockImplementation(async (name:string)=>{
    if (name === 'life_security_audit') return [{id,at:'2026-12-14T12:00:00Z',client:null,tool:'browser_read',
      operation:'screenshot',outcome:'done',session:'90000000-0000-4000-8000-000000000002'}];
    expect(name).toBe('life_security_browser_details');
    return [{id,kind:'screenshot',detail:{},screenshot_path:path}];
  });
  sign.mockResolvedValue({data:{signedUrl:'https://storage.example/signed-image'},error:null});
  const host=document.createElement('div');
  document.body.append(host);
  const root=createRoot(host);
  const cache=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const prior=Reflect.get(globalThis,'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis,'IS_REACT_ACT_ENVIRONMENT',true);
  try {
    await act(async()=>root.render(<QueryClientProvider client={cache}>
      <WhatItSaw connections={[]} generation={1} demo={false}/>
    </QueryClientProvider>));
    await vi.waitFor(async()=>{
      await act(async()=>{});
      expect(host.querySelector('img')?.getAttribute('src')).toBe('https://storage.example/signed-image');
    });
    expect(sign).toHaveBeenCalledWith(path,60);
    const open=host.querySelector<HTMLButtonElement>('button[aria-label="Open screenshot"]')!;
    expect(open).not.toBeNull();
    expect(open.getAttribute('aria-expanded')).toBe('false');
    await act(async()=>open.click());
    await vi.waitFor(async()=>{
      await act(async()=>{});
      expect(host.querySelector('button[aria-label="Close screenshot"]')?.getAttribute('aria-expanded')).toBe('true');
      expect(host.querySelector('img')?.style.width).toBe('100%');
    });
    expect(host.querySelector('li strong')?.textContent).toBe('Looked at the page');
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    cache.clear();
    Reflect.set(globalThis,'IS_REACT_ACT_ENVIRONMENT',prior);
  }
});
