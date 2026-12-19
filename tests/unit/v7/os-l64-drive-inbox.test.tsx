import {flushSync} from 'react-dom';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {ApprovalInboxRow} from '../../../src/data/approval-inbox';
import {ApprovalRow} from '../../../src/features/proposals/AiInbox';
import {canDecide,driveRequestLink,splitInbox} from '../../../src/features/proposals/aiInboxModel';

const now=Date.parse('2026-12-15T00:00:00Z');
const digest='a'.repeat(64);
const card:Extract<ApprovalInboxRow,{family:'drive_request'}>={
 family:'drive_request',kind:'drive_request',request_id:'drive_request:request_123:3',
 title:'Review on your phone',summary:'Open the pending Drive card.',origin_label:'Drive',origin_item_ref:null,
 status:'pending',live:true,created_at:new Date(now).toISOString(),expires_at:new Date(now+20000).toISOString(),
 run_id:null,created_by_client:null,confidence:null,decided_by:null,undo_until:null,
 preview:{family:'drive_request',kind:'drive_request',id:'request_123',task:'task_123',revision:3,digest,action:'open_phone'},
};
let host:HTMLDivElement,root:Root;
beforeEach(()=>{host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(()=>{flushSync(()=>root.unmount());host.remove();vi.restoreAllMocks();});

describe('OS-L64 live phone routing',()=>{
 it('links only to the same native card, with no generic action or dismissal',()=>{
  const command=vi.fn();
  flushSync(()=>root.render(<MemoryRouter><ApprovalRow row={card} now={now} hidden={false} busy={false}
    onDecision={command} onUndo={command} onBrowser={command}/></MemoryRouter>));
  const link=host.querySelector('a')!;
  expect(link.getAttribute('href')).toBe('lemma://drive-request/task_123/request_123/3/'+digest);
  expect(link.textContent).toBe('Open Drive on phone');
  expect(host.querySelectorAll('button')).toHaveLength(0);
  expect(canDecide(card,now)).toBe(false);
  expect(canDecide(card,now,'reject')).toBe(false);
  vi.spyOn(Date,'now').mockReturnValue(now+20000);
  expect(link.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))).toBe(false);
  expect(command).not.toHaveBeenCalled();
 });
 it('drops expired and closed Drive requests instead of retaining them as history',()=>{
  expect(splitInbox([card],now).live).toEqual([card]);
  const closed=splitInbox([card,{...card,status:'approved'}],now+20000);
  expect(closed.live).toEqual([]);
  expect(closed.history).toEqual([]);
 });
 it('requires an exact live request, revision, route and digest',()=>{
  for(const patch of [{revision:2},{revision:0},{task:'../secret'},{digest:'A'.repeat(64)},
    {action:'approve'},{id:'other_ref'},{kind:'upload'},{family:'life'}]){
   expect(driveRequestLink({...card,preview:{...card.preview,...patch}} as ApprovalInboxRow,now)).toBeNull();
  }
  expect(driveRequestLink({...card,live:false},now)).toBeNull();
  expect(driveRequestLink({...card,expires_at:null},now)).toBeNull();
 });
 it('refuses both generic decisions for unknown families including AI sidecar ids',()=>{
  const unknown={...card,family:'future',request_id:'ai:unknown'} as unknown as ApprovalInboxRow;
  expect(canDecide(unknown,now)).toBe(false);
  expect(canDecide(unknown,now,'reject')).toBe(false);
  expect(driveRequestLink(unknown,now)).toBeNull();
 });
});
