import {act,createElement,StrictMode,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Intake,webInputs} from '../../../src/data/attachments/intake';
import {fileReview} from '../../../src/data/attachments/fileReview';
import {ReviewAttachments} from '../../../src/features/attachments/ReviewAttachments';
vi.mock('../../../src/ui/v7/Sheet',()=>({Sheet:({children}:{children:ReactNode})=>children}));
import {afterEach,describe,expect,it,vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {buildMoneyPersona} from '../../../src/data/money/persona';
import {checkImage,evidenceOn,imageAllowed,keepImage,receiptAction,saveImageReview,stageScreenshot,takeScreenshot,
  type Checked,type ReviewRequest} from '../../../src/data/money/evidence';
import {empty,differenceLabel,masked,referenceLabel,reviewFields,wallTime,type Fields} from '../../../src/features/money/evidence/model';

const api=vi.hoisted(()=>({rpc:vi.fn(),upload:vi.fn(),remove:vi.fn(),flags:new Set<string>()}));
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}));
vi.mock('../../../src/flags',()=>({isFlagOn:(key:string)=>api.flags.has(key)}));
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:async()=>({
  owner:'one',sessionId:'session',assertCurrent:()=>undefined,
  client:{rpc:api.rpc,storage:{from:()=>({upload:api.upload,remove:api.remove})}},
})}));
vi.mock('../../../src/data/live/source-backup',()=>({sha256Hex:async()=> 'a'.repeat(64)}));

const source=()=>Object.assign(new File(['image'],'photo.png',{type:'image/png'}),{arrayBuffer:async()=>new ArrayBuffer(5)});
const account=buildMoneyPersona().accounts[0];
const zone='Asia/Kolkata';
const now=Date.parse('2030-01-01T00:00:00Z');
const fields:Fields={...empty,amount:'186',account:account.id,time:'2026-12-20T08:20',category:'food',currency:'INR',
  direction:'expense',status:'successful',reference:'29'};
const parsed=(update:Partial<Fields>={})=>reviewFields('payment',{...fields,...update},account,zone,now);
const aCheck:Checked={state:'created',proof:'d'.repeat(64),match:null,recordedMinor:null,recordedAt:null,differenceMinor:null};

function setup() {
  publishAuth({id:'one'});
  for (const flag of ['money','fileIntake','moneyEvidence']) api.flags.add(flag);
  stageScreenshot(source(),'payment','/money/share',()=>undefined);
  return takeScreenshot('payment')!;
}

afterEach(()=>{api.flags.clear();vi.resetAllMocks();publishAuth(null);});

describe('reviewing an image in Money',()=>{
  it('requires all three gates, a supported image and the original owner',async()=>{
    const draft=setup();
    expect(imageAllowed(source())).toBe(true);
    expect(imageAllowed(new File(['pdf'],'text.pdf',{type:'application/pdf'}))).toBe(false);
    for (const flag of ['money','fileIntake','moneyEvidence']) {
      api.flags.delete(flag);
      expect(evidenceOn()).toBe(false);
      expect(takeScreenshot('payment')).toBeUndefined();
      api.flags.add(flag);
    }
    expect(takeScreenshot('balance')).toBeUndefined();
    publishAuth({id:'two'});
    expect(takeScreenshot('payment')).toBeUndefined();
    await expect(checkImage(draft,parsed()!)).rejects.toThrow();
    expect(api.rpc).not.toHaveBeenCalled();
  });
  it('starts blank and requires an account, date, direction, payment status, INR and exact positive paise',()=>{
    expect(reviewFields('payment',empty,account,zone)).toBeNull();
    for (const key of ['status','direction','account','amount','time','category','currency']) expect(parsed({[key]:''})).toBeNull();
    for (const amount of ['-186','186.001','0','1.2.3']) expect(parsed({amount})).toBeNull();
    expect(parsed()).toEqual(expect.objectContaining({valueMinor:18600,at:'2026-12-20T02:50:00.000Z',reference:undefined}));
    expect(parsed({reference:'UPI32129'})?.reference).toBe('UPI32129');
    expect(referenceLabel('UPI32129')).toBe('Ref ••29');
    expect(masked('Bank 12345678')).toBe('Bank ••78');
  });
  it('retains the original precise balance time and says which side is lower',()=>{
    const source={...account,asOf:'2026-12-20T03:41:22.456123+00:00'};
    for(const kind of ['ledger','available'] as const) {
      const body=reviewFields('balance',{...fields,kind,time:wallTime(source.asOf,zone),amount:'12,050'},source,zone,now);
      expect(body).toEqual({accountId:account.id,type:kind,at:source.asOf,valueMinor:1205000,currency:'INR'});
    }
    expect(differenceLabel(1205000-1211400)).toBe('₹64 lower than recorded');
    expect(differenceLabel(6400)).toBe('₹64 higher than recorded');
    expect(differenceLabel(null)).toContain('not compared');
  });
  it('uses a stable intent for retry, only keeps by request, and discards an image independently',async()=>{
    const draft=setup();
    const receipt={id:draft.id,version:1,entryId:'entry',kept:false,undone:false};
    api.rpc.mockResolvedValueOnce({data:aCheck}).mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({data:receipt});
    const review=await checkImage(draft,parsed()!);
    expect(api.upload).not.toHaveBeenCalled();
    await expect(saveImageReview(draft,review)).rejects.toThrow('timeout');
    expect((await saveImageReview(draft,review)).entryId).toBe('entry');
    expect(api.rpc.mock.calls[1]).toEqual(api.rpc.mock.calls[2]);
    expect(api.upload).not.toHaveBeenCalled();
    api.upload.mockResolvedValueOnce({error:null});
    await keepImage(draft,review);
    expect(api.upload).toHaveBeenCalledWith('one/review/'+draft.id,draft.file,{upsert:false,contentType:'image/png'});
    api.remove.mockResolvedValue({error:null});
    await receiptAction(draft.current,draft.id,'forget');
    expect(api.remove).toHaveBeenCalledWith(['one/review/'+draft.id]);
    expect(api.rpc.mock.calls.map(([,body])=>body.p_action)).toEqual(['check','save','save','keep','forget']);
  });
  it.each([{status:'failed'},{status:'pending'},{direction:'refund'},{direction:'transfer'}] as Partial<Fields>[])(
    'routes %o to a note and keeps it out of expenses',async update=>{
      const draft=setup();
      api.rpc.mockResolvedValueOnce({data:{...aCheck,state:'note'}}).mockResolvedValueOnce({data:{
        id:draft.id,version:1,undone:false,kept:false}});
      const review=await checkImage(draft,parsed({...update,category:''})!);
      await saveImageReview(draft,review);
      const request:ReviewRequest=api.rpc.mock.calls[1][1].p_doc;
      expect(request).toEqual(expect.objectContaining(update));
      expect(api.rpc.mock.calls[1][1].p_action).toBe('note');
    });
});

describe('selected file review destinations',()=>{
  for (const [label,path,target] of [
    ['New path','/projects/new','newPath'],
    ['Use in Workflows','/life?section=workflows','workflowInput'],
    ['Review a payment','/money/evidence/payment','payment'],
    ['Check a balance','/money/evidence/balance','balance'],
  ] as const) it('hands the explicit selection to '+label+' with no upload or save',async()=>{
    publishAuth({id:'one'});
    for (const flag of ['money','fileIntake','moneyEvidence','workflows','driveTasks']) api.flags.add(flag);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
    const paper=new File(['paper'],'chapter.pdf',{type:'application/pdf'});
    const image=source(),pdfRead=vi.fn(async()=>paper),imageRead=vi.fn(async()=>image);
    const draft=new Intake();
    draft.add([{...webInputs([paper])[0],read:pdfRead},{...webInputs([image])[0],read:imageRead}]);
    const view=document.createElement('div'),root=createRoot(view),go=vi.fn();
    const button=(title:string)=>Array.from(view.querySelectorAll('button')).find(b=>b.textContent?.startsWith(title))!;
    try {
      await act(async()=>root.render(createElement(StrictMode,null,
        createElement(ReviewAttachments,{draft,onNavigate:go}))));
      await act(async()=>button('Use files in…').click());
      expect(pdfRead).not.toHaveBeenCalled();
      expect(imageRead).not.toHaveBeenCalled();
      await act(async()=>button(label).click());
      if (target!=='workflowInput') {
        expect(go).not.toHaveBeenCalled();
        expect(view.textContent).toContain('Choose the destination again');
        await act(async()=>button(label).click());
      }
      expect(go.mock.calls).toEqual([[path]]);
      const study=target==='newPath',task=target==='workflowInput';
      expect(pdfRead).toHaveBeenCalledTimes(study||task?1:0);
      expect(imageRead).toHaveBeenCalledTimes(study?0:1);
      const selected=study||task?fileReview(target):takeScreenshot(target);
      expect(selected?.current()).toBe(true);
      if (selected && 'files' in selected) expect(selected.files).toEqual(task?[paper,image]:[paper]);
      else expect(selected?.file).toBe(image);
      expect(api.rpc).not.toHaveBeenCalled();
      expect(api.upload).not.toHaveBeenCalled();
      await act(async()=>draft.remove(draft.get().items[0].ref));
      expect(selected?.current()).toBe(false);
      expect(study||task?fileReview(target):takeScreenshot(target)).toBeUndefined();
    } finally {
      await act(async()=>root.unmount());
      draft.revoke();
      vi.unstubAllGlobals();
    }
  });
});

it('retains the first staged file until replacement and rejects an invalidated selection before binding',async()=>{
  publishAuth({id:'one'});
  for(const key of ['workflows','driveTasks','fileIntake']) api.flags.add(key);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const [{FileInputs},{blankPlan,port,resource},{stageReview}]=await Promise.all([
    import('../../../src/features/workflows/FileInputs'),
    import('../../../src/features/workflows/outline'),
    import('../../../src/data/attachments/fileReview'),
  ]);
  const draft=new Intake();
  draft.add(webInputs(['First.pdf','Second.pdf'].map(name=>new File([name],name,{type:'application/pdf'}))));
  const {revision,items}=draft.get();
  stageReview('workflowInput',draft,revision,await draft.resolve('workflowInput',revision,items.map(i=>i.ref)));
  const until=new Date(Date.now()+300000).toISOString();
  api.rpc.mockImplementation(async(name:string)=>({data:name==='workflow_input_options'?
    {files:[],manager:'Admin',reader:'Tutor',until}:[]}));
  const plan={...blankPlan('Review'),input_schema:[port('notes','document')],
    resources:[{...resource('lesson','file'),ports:[port('source','document')]}]};
  const context={task:'lesson-task',draft:'draft-001',plan:plan.plan_id,revision:plan.revision,title:'Lesson task'};
  const view=document.createElement('div'),root=createRoot(view);
  const button=(label:string)=>Array.from(view.querySelectorAll('button')).find(b=>b.textContent?.trim()===label)!;
  try {
    await act(async()=>root.render(createElement(FileInputs,{context,plan,preview:false,invalidate:vi.fn()})));
    await act(async()=>button('Use First.pdf').click());
    await act(async()=>button('Use Second.pdf').click());
    expect(view.textContent).toContain('This input takes one file.');
    expect(view.textContent).toContain('First.pdf · Lesson task');
    expect(view.textContent).not.toContain('Second.pdf · Lesson task');
    expect(view.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(false);
    const send=button('Ask the manager');
    expect(send.disabled).toBe(false);
    await act(async()=>draft.remove(items[0].ref));
    expect(send.disabled).toBe(true);
    expect(view.textContent).toContain('Pick again');
    expect(api.rpc.mock.calls.map(([name])=>name)).not.toContain('workflow_input_bind');
    expect(api.upload).not.toHaveBeenCalled();
  } finally {
    await act(async()=>root.unmount());
    draft.revoke();
    vi.unstubAllGlobals();
  }
});
