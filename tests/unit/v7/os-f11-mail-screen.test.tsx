import * as integrations from "../../../src/data/life/integrations";
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import * as ai from '../../../src/data/ai-inbox';
import * as feed from '../../../src/data/life/feed';
import * as rowActions from '../../../src/data/life/rowActions';
import * as mailRead from '../../../src/data/life/mailRead';
import * as ownerWrites from '../../../src/features/settings/v8/settingsOwnerWrite';
import Mail from '../../../src/features/life/Mail';

const owner='11111111-1111-4111-8111-111111111111';
const id='22222222-2222-4222-8222-222222222222';
const message:feed.MailMessage={id,subject:'Indexed seminar message',snippet:'The original indexed message',
 received_at:'2026-12-15T10:00:00Z',source:null,activity:null,mail_kind:'seminar',unread:true};
const metadata:ai.AiMailData={settings:{tags:[],watches:[],policies:[],runs:[],paused:false},tags:[],
 states:[{item_ref:'mail:'+id,state:'processed',summary:'The settled AI summary'}]};
let host:HTMLDivElement,root:Root,queries:QueryClient;
const settle=async()=>{await act(async()=>{await vi.advanceTimersByTimeAsync(10);});};

beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.useFakeTimers({now:new Date('2026-12-15T10:05:00Z')});
 publishAuth({id:owner});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 queries=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity,gcTime:Infinity,networkMode:'always'}}});
 queries.setQueryData(['settings'],{timeZone:'UTC'});
 vi.spyOn(feed,'getLifeMail').mockResolvedValue(message);
 vi.spyOn(rowActions,'nextLifeSnooze').mockResolvedValue(null);
 vi.spyOn(mailRead,'markLifeMailRead').mockResolvedValue(undefined);
 vi.spyOn(ownerWrites,'settingsOwnerClient').mockResolvedValue({db:{},owner,sessionId:'test',verify:()=>{}} as never);
});
afterEach(async()=>{
 await act(async()=>root.unmount());queries.clear();host.remove();
 publishAuth(null);window.history.replaceState(null,'','/');
 vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();
});
async function render(v12:boolean,enabled=true,list=false){
 window.history.replaceState(null,'','/?demo=0&flags=life,v8Look,'+(v12?'v12Look':'-v12Look')+','+(enabled?'aiInbox':'-aiInbox'));
 await act(async()=>root.render(<QueryClientProvider client={queries}>
  <MemoryRouter initialEntries={[list?'/life/mail':'/life/mail?message='+id]}><Mail/></MemoryRouter>
 </QueryClientProvider>));
 await settle();
}

describe('OS-F11 Mail detail settles with AI metadata',()=>{
 it.each([false,true])('keeps one loading screen until delayed metadata settles (v12=%s)',async v12=>{
  let finish!:(value:ai.AiMailData)=>void;
  const read=vi.spyOn(ai,'readAiMail').mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  await render(v12);
  expect(read).toHaveBeenCalledExactlyOnceWith(expect.anything(),owner,['mail:'+id]);
  expect(host.querySelectorAll('.v8-skeleton')).toHaveLength(1);
  expect(host.textContent).toContain('Loading message');
  expect(host.textContent).not.toContain(message.subject);
  expect(host.textContent).not.toContain('Tags and analysis');
  expect(mailRead.markLifeMailRead).not.toHaveBeenCalled();
  await act(async()=>finish(metadata));await settle();
  expect(host.querySelector('.v8-skeleton')).toBeNull();
  expect(host.textContent).toContain(message.subject);
  expect(host.textContent).toContain('The settled AI summary');
  expect(host.querySelector('[aria-label="AI tags and analysis"]')).not.toBeNull();
  expect(document.activeElement?.textContent).toBe(message.subject);
  expect(mailRead.markLifeMailRead).toHaveBeenCalledExactlyOnceWith(false,id);
 });
 it.each([false,true])('shows one retryable error and renders both parts only after recovery (v12=%s)',async v12=>{
  const read=vi.spyOn(ai,'readAiMail').mockRejectedValueOnce(new Error('Metadata unavailable')).mockResolvedValue(metadata);
  await render(v12);
  expect(host.textContent).not.toContain(message.subject);
  expect(host.querySelector('[aria-label="AI tags and analysis"]')).toBeNull();
  expect(host.querySelector('.v8-skeleton')).toBeNull();
  expect(host.querySelectorAll('.v8-banner-status[role="status"]')).toHaveLength(1);
  expect(host.textContent).toContain('Message could not be loaded');
  expect(mailRead.markLifeMailRead).not.toHaveBeenCalled();
  const retry=[...host.querySelectorAll('button')].find(button=>button.textContent==='Retry');
  expect(retry).toBeDefined();
  await act(async()=>retry!.click());await settle();
  expect(read).toHaveBeenCalledTimes(2);
  expect(host.querySelector('.v8-banner')).toBeNull();
  expect(host.textContent).toContain(message.subject);
  expect(host.textContent).toContain('The settled AI summary');
  expect(mailRead.markLifeMailRead).toHaveBeenCalledExactlyOnceWith(false,id);
 });
 it('does not query metadata or delay the original message with AI Inbox off',async()=>{
  const read=vi.spyOn(ai,'readAiMail');
  await render(false,false);
  expect(read).not.toHaveBeenCalled();
  expect(host.textContent).toContain(message.subject);
  expect(host.querySelector('[aria-label="AI tags and analysis"]')).toBeNull();
 });
});

describe('OS-F11 Mail processing totals',()=>{
 it.each([false,true])('counts only the filtered rows and restores the total on clear (v12=%s)',async v12=>{
  const second={...message,id:'33333333-3333-4333-8333-333333333333',subject:'Review travel'};
  vi.spyOn(feed,'listMail').mockResolvedValue([message,second]);
  vi.spyOn(integrations,'readIntegrations').mockResolvedValue([]);
  vi.spyOn(ai,'readAiMail').mockResolvedValue({
   ...metadata,settings:{...metadata.settings,tags:[{id:'travel',name:'Travel',description:'Travel',color:'blue',
     ai_applies:true,watch:false,rule_kind:null,created_by:'ai_suggested_and_approved'}]},
   tags:[{item_ref:'mail:'+second.id,tag_id:'travel',source:'ai',removed:false}],
   states:[{item_ref:'mail:'+second.id,state:'needs_owner',summary:null}],
  });
  await render(v12,true,true);
  await settle();
  expect(host.textContent).toContain('1 not processed yet');
  if(v12)await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Filter mail"]')!.click());
  const select=async(value:string,option:string)=>{
   const field=document.querySelector<HTMLOptionElement>('option[value="'+option+'"]')!.parentElement as HTMLSelectElement;
   await act(async()=>{field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}));});
  };
  await select('needs_owner','needs_owner');
  await select('ai','ai');
  expect(host.textContent).not.toContain(message.subject);
  expect(host.textContent).toContain(second.subject);
  expect(host.textContent).toContain('0 not processed yet (matching messages)');
  await select('all','needs_owner');
  await select('all','ai');
  expect(host.textContent).toContain(message.subject);
  expect(host.textContent).toContain('1 not processed yet');
  expect(host.textContent).not.toContain('(matching messages)');
 });
});
