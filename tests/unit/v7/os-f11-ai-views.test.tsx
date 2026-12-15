import {type ReactNode} from 'react';
import {flushSync} from 'react-dom';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {ApprovalInboxRow} from '../../../src/data/approval-inbox';
import type {AiMailData,AiTag} from '../../../src/data/ai-inbox';
import type {MailMessage} from '../../../src/data/life/feed';
import {ApprovalRow} from '../../../src/features/proposals/AiInbox';
import {ApprovalRules,MoneyExclusionEditor,aiSettingsSearchRows,demoAiSettings} from '../../../src/features/settings/v8/AiSettings';
import {MailAiPreview,MailAiFilters,emptyMailAiFilter,readMailPins,writeMailPins,mailMatchesAi} from '../../../src/features/life/MailAi';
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
 it('saves or dismisses a waiting Life collection in its own row and exposes only discard on a capture',()=>{
  const decide=vi.fn();
  const collection={...base,request_id:'life:'+id,family:'life',kind:'collection',
   preview:{family:'life',kind:'collection',id,payload:{rows:[{title:'First reference'}]}}} as ApprovalInboxRow;
  const draw=(row:ApprovalInboxRow)=>render(<ApprovalRow row={row} now={now} hidden={false} busy={false} onDecision={decide} onUndo={vi.fn()}/>);
  draw(collection);
  flushSync(()=>buttons().find(button=>button.textContent==='Save collection')!.click());
  expect(decide).toHaveBeenCalledWith(collection,'approve',undefined);
  flushSync(()=>buttons().find(button=>button.textContent==='Dismiss')!.click());
  expect(decide).toHaveBeenCalledWith(collection,'reject');
  const capture={...collection,kind:'capture',preview:{family:'life',kind:'capture',id,payload:{type:'text',text:'A note'}}} as ApprovalInboxRow;
  draw(capture);
  expect(buttons().map(button=>button.textContent)).toEqual(['Discard capture']);
  flushSync(()=>buttons()[0].click());
  expect(decide).toHaveBeenCalledWith(capture,'reject');
  draw({...collection,status:'approved'});
  expect(buttons()).toHaveLength(0);
 });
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
 it('keeps excluded accounts until explicitly unchecked and saves the owner merchant list',()=>{
  const save=vi.fn();
  render(<MoneyExclusionEditor value={{merchants:['campus cafe'],accountIds:['archived']}}
   accounts={[{id,label:'Wallet'}]} save={save} busy={false}/>);
  const editor=host.querySelector('textarea')!;
  expect(editor.value).toBe('campus cafe');
  editor.value='  Campus Cafe  \n\nCorner Store';
  const boxes=host.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
  expect(boxes[1].checked).toBe(true);
  flushSync(()=>{boxes[0].click();buttons()[0].click();});
  expect(save).toHaveBeenCalledWith({name:'ai_set_money_exclusions',args:{p_merchants:['Campus Cafe','Corner Store'],p_account_ids:[id,'archived']}});
  editor.value='   ';
  flushSync(()=>{boxes[0].click();boxes[1].click();buttons()[0].click();});
  expect(save).toHaveBeenLastCalledWith({name:'ai_set_money_exclusions',args:{p_merchants:[],p_account_ids:[]}});
 });
 it('offers the seeded category rule and permits explicit Ask',()=>{
  const save=vi.fn();
  render(<ApprovalRules policies={[]} save={save} busy={false}/>);
  const select=Array.from(host.querySelectorAll('select')).find(el=>el.parentElement?.textContent?.includes('categorise'))!;
  expect(select.value).toBe('auto');
  select.value='ask';
  flushSync(()=>select.dispatchEvent(new Event('change',{bubbles:true})));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({name:'ai_set_policy',args:expect.objectContaining({p_kind:'categorise',p_mode:'ask'})}));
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

describe('OS-F11 continuation',()=>{
 it('keeps pins across reads and isolates owners',()=>{
  const a='os-f11-owner-a',b='os-f11-owner-b';
  try{
   writeMailPins(a,['ai']);writeMailPins(b,['other']);
   expect(readMailPins(a)).toEqual(['ai']);expect(readMailPins(b)).toEqual(['other']);
   expect(readMailPins(null)).toEqual([]);
   writeMailPins(a,[]);expect(readMailPins(a)).toEqual([]);expect(readMailPins(b)).toEqual(['other']);
  }finally{localStorage.removeItem('lemma:ai-mail:pinned:'+a);localStorage.removeItem('lemma:ai-mail:pinned:'+b);}
 });
 it('registers AI search only under its flag and provides demo data',()=>{
  expect(aiSettingsSearchRows(false)).toEqual([]);
  expect(aiSettingsSearchRows(true)[0]).toMatchObject({label:'AI',href:'/settings?section=ai'});
  expect(aiSettingsSearchRows(true)[0].synonyms).toContain('approval rules');
  expect(demoAiSettings.tags[0].name).toBe('Seminar');expect(demoAiSettings.watches[0].tag_ids).toContain(demoAiSettings.tags[0].id);
 });
 it('offers card faces and edits with the current card as fallback',()=>{
  const row={...base,family:'study',kind:'card_edit',request_id:'study:'+id,preview:{family:'study',kind:'card_edit',id,project_id:id,payload:{front:'New question',note_no:1}},currentCard:{front:'Old question',back:'Answer',type:'basic'}} as ApprovalInboxRow;
  render(<ApprovalRow row={row} now={now} hidden={false} busy={false} onDecision={vi.fn()} onUndo={vi.fn()}/>);
  expect(host.textContent).toContain('Old question');expect(host.textContent).toContain('New question');expect(host.textContent).toContain('Answer');
  flushSync(()=>buttons().find(button=>button.textContent==='Edit fields')!.click());
  expect([...host.querySelectorAll('textarea')].map(node=>node.value)).toEqual(['New question','Answer']);
  flushSync(()=>buttons().find(button=>button.textContent==='Cancel edits')!.click());
  expect(host.querySelector('textarea')).toBeNull();
 });
 it('answers clarify options using the contract choice id',()=>{
  const row={...base,family:'life',kind:'clarify',request_id:'ai:'+id,preview:{family:'life',kind:'clarify',id,payload:{question:'Choose',options:[{id:'yes',label:'Yes'},{id:'no',label:'No'}],allow_text:false},answer:null}} as ApprovalInboxRow;
  const decide=vi.fn();
  render(<ApprovalRow row={row} now={now} hidden={false} busy={false} onDecision={decide} onUndo={vi.fn()}/>);
  expect(buttons().find(button=>button.textContent==='Approve')!.disabled).toBe(true);
  flushSync(()=>host.querySelector<HTMLInputElement>('input[type=radio]')!.click());
  flushSync(()=>buttons().find(button=>button.textContent==='Approve')!.click());
  expect(decide).toHaveBeenCalledWith(row,'approve',{choice_id:'yes'});
 });
 it('renders the plan change operations separately from the generic fields',()=>{
  const row={...base,family:'study',kind:'plan_change',request_id:'study:'+id,preview:{family:'study',kind:'plan_change',id,project_id:id,payload:{ops:[{op:'add',title:'Compactness',code:'CP2'}]}}} as ApprovalInboxRow;
  render(<ApprovalRow row={row} now={now} hidden={false} busy={false} onDecision={vi.fn()} onUndo={vi.fn()}/>);
  expect(host.querySelector('[aria-label="Plan changes"]')?.textContent).toContain('Compactness');
 });
 it('does not match an AI tag when the selected origin belongs to another tag',()=>{
  expect(mailMatchesAi(mail,data,{tag:'ai',state:'all',source:'owner'})).toBe(false);
  expect(mailMatchesAi(mail,data,{tag:'owner',state:'all',source:'owner'})).toBe(true);
 });
 it('renders receipt details only for a visible request',()=>{
  const row={...moneyRow,preview:{family:'money',kind:'spending',id,payload:{merchant:'Market',amount_minor:12500,value_on:'2026-12-14',evidence:{kind:'receipt'}},answer:null}} as ApprovalInboxRow;
  render(<ApprovalRow row={row} now={now} hidden={false} busy={false} onDecision={vi.fn()} onUndo={vi.fn()}/>);
  const receipt=host.querySelector('[aria-label="Receipt preview"]');
  expect(receipt?.textContent).toContain('Market');expect(receipt?.textContent).toContain('125.00');expect(receipt?.textContent).toContain('2026-12-14');
 });
 it('requires an explicit active account and preserves it alongside edited spending fields',()=>{
  const decide=vi.fn(),editing=vi.fn();
  const row={...moneyRow,preview:{family:'money',kind:'spending',id,payload:{merchant:'Kiosk 3',amount_minor:1000,value_on:'2026-12-02'},answer:null}} as ApprovalInboxRow;
  const accounts=[{id,label:'Owner wallet',archived:false},{id:'archived',label:'Archived account',archived:true}];
  const draw=(hidden=false)=>render(<ApprovalRow row={row} now={now} hidden={hidden} busy={false} onDecision={decide} onUndo={vi.fn()}
   accounts={accounts} accountsStatus="ready" onEditingChange={editing}/>);
  draw();
  const select=host.querySelector('select')!;
  expect(select.value).toBe('');expect([...select.options].map(option=>option.text)).toEqual(['Choose an account','Owner wallet']);
  expect(buttons().find(button=>button.textContent==='Approve')!.disabled).toBe(true);
  expect(buttons().find(button=>button.textContent==='Dismiss')!.disabled).toBe(false);
  select.value=id;flushSync(()=>select.dispatchEvent(new Event('change',{bubbles:true})));
  flushSync(()=>buttons().find(button=>button.textContent==='Approve')!.click());
  expect(decide).toHaveBeenLastCalledWith(row,'approve',{account_id:id});
  expect(editing).toHaveBeenCalledWith(row.request_id,true);
  flushSync(()=>buttons().find(button=>button.textContent==='Edit fields')!.click());
  const merchant=host.querySelector('textarea')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(merchant,'Corner kiosk');
  flushSync(()=>merchant.dispatchEvent(new Event('input',{bubbles:true})));
  flushSync(()=>buttons().find(button=>button.textContent==='Approve')!.click());
  expect(decide).toHaveBeenLastCalledWith(row,'approve',{account_id:id,merchant:'Corner kiosk'});
  draw(true);expect(host.querySelector('select')).toBeNull();expect(host.textContent).not.toContain('Owner wallet');
  expect(host.textContent).not.toContain('Kiosk 3');expect(buttons()).toHaveLength(0);
 });
 it('renders every categorise transaction and proposed split before approval, then removes them under Hide',()=>{
  const row={...moneyRow,request_id:'money:'+id,kind:'categorise',title:'Categorise two purchases',
   preview:{family:'money',kind:'categorise',id,version:1,effects:[],citations:[],patch:{items:[
    {entryNo:17,categoryKey:'books'},
    {entryNo:18,splits:[{categoryId:id,amountBaseMinor:1200},{categoryId:'other-category',amountBaseMinor:1000}]},
   ]},transactions:[
    {entry_no:17,merchant:'Campus Cafe',value_on:'2026-12-01',amount_minor:-45000,currency:'INR',categories:[{label:'Books',amount_minor:null}]},
    {entry_no:18,merchant:'Transit kiosk',value_on:'2026-12-02',amount_minor:-2200,currency:'INR',categories:[{label:'Travel',amount_minor:1200},{label:'Meals',amount_minor:1000}]},
   ]}} as ApprovalInboxRow;
  const decide=vi.fn();
  const draw=(hidden:boolean)=>render(<ApprovalRow row={row} now={now} hidden={hidden} busy={false} onDecision={decide} onUndo={vi.fn()}/>);
  draw(false);
  const preview=host.querySelector('[aria-label="Categorisation preview"]');
  expect(preview?.querySelectorAll('article')).toHaveLength(2);
  for(const detail of ['Campus Cafe','450.00','2026-12-01','Books','Transit kiosk','22.00','2026-12-02','Travel','12.00','Meals','10.00'])
   expect(preview?.textContent).toContain(detail);
  expect(host.textContent).not.toContain('categoryId');
  expect(host.textContent).not.toContain('entryNo');
  flushSync(()=>buttons().find(button=>button.textContent==='Approve')!.click());
  expect(decide).toHaveBeenCalledWith(row,'approve',undefined);
  draw(true);
  expect(host.querySelector('[aria-label="Categorisation preview"]')).toBeNull();
  for(const detail of ['Campus Cafe','Transit kiosk','450.00','22.00','Books','Travel','Meals','Categorise two purchases'])
   expect(host.textContent).not.toContain(detail);
  expect(buttons()).toHaveLength(0);
 });
 it('keeps Dismiss but withholds categorise approval when any owner detail is missing',()=>{
  const decide=vi.fn();
  const row={...moneyRow,request_id:'money:'+id,kind:'categorise',preview:{family:'money',kind:'categorise',id,
   version:1,effects:[],citations:[],patch:{items:[{entryNo:17,categoryKey:'books'},{entryNo:18,categoryKey:'travel'}]},
   transactions:[{entry_no:17,merchant:'Campus Cafe',value_on:'2026-12-01',amount_minor:-45000,currency:'INR',categories:[{label:'Books',amount_minor:null}]},
    {entry_no:null,merchant:'',value_on:null,amount_minor:null,currency:null,categories:[{label:null,amount_minor:null}]}]}} as ApprovalInboxRow;
  render(<ApprovalRow row={row} now={now} hidden={false} busy={false} onDecision={decide} onUndo={vi.fn()}/>);
  expect(host.textContent).toContain('Transaction details unavailable');
  expect(buttons().map(button=>button.textContent)).toEqual(['Dismiss']);
  flushSync(()=>buttons()[0].click());
  expect(decide).toHaveBeenCalledWith(row,'reject');
 });
 it('matches metadata for messages beyond the first page',()=>{
  const late={...mail,id:'late'};
  const corpus={...data,tags:[...data.tags,{item_ref:'mail:late',tag_id:'ai',source:'ai' as const,removed:false}],states:[{item_ref:'mail:late',state:'needs_owner' as const,summary:null}]};
  const filter={tag:'ai',state:'needs_owner' as const,source:'ai' as const};
  expect(mailMatchesAi(mail,corpus,filter)).toBe(false);expect(mailMatchesAi(late,corpus,filter)).toBe(true);
 });
});
