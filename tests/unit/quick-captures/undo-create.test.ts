import {beforeEach,expect,it,vi} from 'vitest';
import {createLiveQuickCaptureApi} from '../../../src/data/quick-captures/live';

const f=vi.hoisted(()=>({
  owner:'11111111-1111-4111-8111-111111111111',
  rpc:vi.fn(),remove:vi.fn(),row:vi.fn(),eq:vi.fn(),
}));
vi.mock('../../../src/data/authBoundary',()=>({authOwner:()=>f.owner}));
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({
  rpc:f.rpc,storage:{from:()=>({remove:f.remove})},
  from:()=>({select:()=>{const query={eq:(...args:unknown[])=>{f.eq(...args);return query;},maybeSingle:f.row};return query;}}),
})}));
const note={id:'22222222-2222-4222-8222-222222222222',version:1,createdAt:'2026-12-21T00:00:00.002300+00:00'};
const file='33333333-3333-4333-8333-333333333333';
const key=f.owner+'/'+file;
beforeEach(()=>{f.rpc.mockReset();f.remove.mockReset();});

it('sends only the exact receipt and never uses the previous unconditional discard',async()=>{
  f.rpc.mockResolvedValue({data:{removed:false,files:[key]}});
  expect(await createLiveQuickCaptureApi().undoCreate!(note)).toBe('changed');
  expect(f.rpc).toHaveBeenCalledExactlyOnceWith('quick_capture_undo_create',{
    p_id:note.id,p_expected_version:1,p_created_at:note.createdAt,
  });
  expect(f.remove).not.toHaveBeenCalled();
});
it('keeps the note when the conditional RPC is unavailable',async()=>{
  f.rpc.mockResolvedValue({error:{message:'unavailable'}});
  await expect(createLiveQuickCaptureApi().undoCreate!(note)).rejects.toThrow('Could not undo');
  expect(f.rpc).toHaveBeenCalledOnce();expect(f.remove).not.toHaveBeenCalled();
});
it('releases only this owner’s file and confirms its removal after the delete wins',async()=>{
  f.rpc.mockResolvedValueOnce({data:{removed:true,files:[key,'elsewhere/'+file]}})
    .mockResolvedValueOnce({data:{released:1,pending:0}});
  f.remove.mockResolvedValue({data:[{name:key}]});
  expect(await createLiveQuickCaptureApi().undoCreate!(note)).toBe('removed');
  expect(f.remove).toHaveBeenCalledExactlyOnceWith([key]);
  expect(f.rpc).toHaveBeenLastCalledWith('quick_capture_files_removed',{p_file_ids:[file]});
});
it('distinguishes a successful note removal with pending file cleanup',async()=>{
  f.rpc.mockResolvedValue({data:{removed:true,files:[key]}});
  f.remove.mockResolvedValue({error:{message:'offline'}});
  expect(await createLiveQuickCaptureApi().undoCreate!(note)).toBe('cleanup');
  expect(f.rpc).toHaveBeenCalledOnce();
});
it('reads one note of this owner to tell a removed note from an unreadable one',async()=>{
  const api=createLiveQuickCaptureApi();
  f.row.mockResolvedValueOnce({data:null});
  expect(await api.read!(note.id)).toBeNull();
  expect(f.eq.mock.calls).toEqual([['user_id',f.owner],['id',note.id]]);
  f.row.mockResolvedValueOnce({data:{id:note.id,body:'Kept',attachments:[],status:'done',version:2,created_at:note.createdAt}});
  expect(await api.read!(note.id)).toMatchObject({id:note.id,status:'done',version:2});
  f.row.mockResolvedValueOnce({error:{message:'offline'}});
  await expect(api.read!(note.id)).rejects.toThrow('Could not check');
});
