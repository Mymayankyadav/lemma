import {type ReactNode} from 'react';
import {flushSync} from 'react-dom';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {ApprovalInboxRow} from '../../../src/data/approval-inbox';
import type {AiMailData,AiTag} from '../../../src/data/ai-inbox';
import type {MailMessage} from '../../../src/data/life/feed';
import {ApprovalRow} from '../../../src/features/proposals/AiInbox';
import {ApprovalRules} from '../../../src/features/settings/v8/AiSettings';
import {MailAiPreview,MailAiFilters,emptyMailAiFilter} from '../../../src/features/life/MailAi';
import {CaptureOutcome} from '../../../src/features/proposals/CaptureOutcome';

vi.mock('../../../src/ui/MathText',()=>({MathText:({source}:{source:string})=><span>{source}</span>}));
vi.mock('../../../src/features/proposals/useAiInbox',()=>({
 useCaptureCounts:()=>({isSuccess:true,data:{total:3,applied:2}}),
 useAiCommand:vi.fn(),useAiSettings:vi.fn(),useAiMail:vi.fn(),useApprovalInbox:vi.fn(),useBrowserInboxAction:vi.fn(),
}));

let host:HTMLDivElement,root:Root;
beforeEach(()=>{host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(()=>{flushSync(()=>root.unmount());host.remove();});
const render=(node:ReactNode)=>flushSync(()=>root.render(<MemoryRouter>{node}</MemoryRouter>));
const buttons=()=>Array.from(host.querySelectorAll('button'));
const now=Date.parse('2026-12-15T00:00:00Z');
const id='11111111-1111-4111-8111-111111111111';
const base={title:'Example',summary:'Secret amount 1234',origin_item_ref:null,origin_label:'Mail',run_id:null,created_by_client:null,confidence:null,status:'pending',live:false,expires_at:null,decided_by:null,undo_until:null,created_at:new Date(now).toISOString()};
const browserRow={...base,family:'browser',kind:'site_access',request_id:'browser:'+id,live:true,expires_at:new Date(now+102000).toISOString(),preview:{family:'browser',kind:'site_access',id,site_request_id:id,origin:'https://example.test',access_level:'read',reason:'Read a page',on_phone:false}} as ApprovalInboxRow;
const moneyRow={...base,family:'money',kind:'spending',request_id:'ai:'+id,preview:{family:'money',kind:'spending',id,payload:{amount:1234},answer:null}} as ApprovalInboxRow;
const mail:MailMessage={id,subject:'Seminar',snippet:'Example',received_at:new Date(now).toISOString(),source:null,activity:null,mail_kind:'seminar'};
const tag=(key:string,name:string,rule_kind:string|null=null,created_by:AiTag['created_by']='owner'):AiTag=>({id:key,name,description:'',color:'grey',ai_applies:true,watch:false,rule_kind,created_by});
const data:AiMailData={settings:{tags:[tag('rule','Seminar','seminar'),tag('ai','Travel',null,'ai_suggested_and_approved'),tag('owner','Important')],watches:[],policies:[],runs:[],paused:false},tags:[{item_ref:'mail:'+id,tag_id:'rule',source:'owner',removed:true},{item_ref:'mail:'+id,tag_id:'ai',source:'ai',removed:false},{item_ref:'mail:'+id,tag_id:'owner',source:'owner',removed:false}],states:[]};

describe('OS-F11 views',()=>{
 it('never exposes a hidden Money title, amount, preview or action',()=>{
  render(<ApprovalRow row={moneyRow} now={now} hidden busy={false} onDecision={vi.fn()} onUndo={vi.fn()}/>);
  expect(host.textContent).toContain('amounts hidden');expect(host.textContent).not.toContain('1234');expect(host.textContent).not.toContain('Example');expect(buttons()).toHaveLength(0);
 });
 it('routes live site actions separately from generic decide and hides them on expiry',()=>{
  const decide=vi.fn(),site=vi.fn();
  const draw=(clock:number)=>render(<ApprovalRow row={browserRow} now={clock} hidden={false} busy={false} onDecision={decide} onUndo={vi.fn()} onBrowser={site}/>);
  draw(now);expect(host.textContent).toContain('Expires in 1:42');
  flushSync(()=>buttons().find(button=>button.textContent==='Allow once on phone')!.click());
  expect(site).toHaveBeenCalledWith(browserRow,'allow');expect(decide).not.toHaveBeenCalled();
  flushSync(()=>buttons().find(button=>button.textContent==='Deny')!.click());
  expect(site).toHaveBeenCalledWith(browserRow,'deny');expect(decide).not.toHaveBeenCalled();
  draw(now+102000);expect(buttons()).toHaveLength(0);
 });
 it('keeps Access always ask and states all never-automatic actions',()=>{
  render(<ApprovalRules policies={[]} save={vi.fn()} busy={false}/>);
  expect(host.textContent).toContain('Access: Always ask');
  expect(host.textContent).toContain('Never automatic: sending messages, paying or moving money, deleting, sharing');
  expect(Array.from(host.querySelectorAll('select')).every(select=>!select.parentElement?.textContent?.includes('access'))).toBe(true);
 });
 it('shows AI and owner chip provenance, respects owner removal, keeps unprocessed mail visible',()=>{
  render(<MailAiPreview row={mail} data={data}/>);
  expect(host.querySelector('[data-origin="ai"]')?.textContent).toContain('✦ Travel');
  expect(host.querySelector('[data-origin="owner"]')?.textContent).toContain('Important · You');
  expect(host.textContent).not.toContain('Seminar');expect(host.textContent).toContain('Not processed yet');
 });
 it('selects a suggested AI tag view and exposes state and origin filters',()=>{
  const change=vi.fn();render(<MailAiFilters data={data} filter={emptyMailAiFilter} onChange={change}/>);
  expect(host.textContent).toContain('Suggested by AI');expect(host.textContent).toContain('Needs you');expect(host.textContent).toContain('Tagged by');
  flushSync(()=>buttons().find(button=>button.textContent==='✦ Travel')!.click());
  expect(change).toHaveBeenCalledWith({...emptyMailAiFilter,tag:'ai'});
 });
 it('shows capture request and applied counts',()=>{
  render(<CaptureOutcome id={id}/>);expect(host.textContent).toContain('3 requests · 2 applied');
 });
});
