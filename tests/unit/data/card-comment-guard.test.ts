import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {authGeneration,publishAuth} from '../../../src/data/authBoundary';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import {LiveAdapter} from '../../../src/data/live/adapter';

const db=vi.hoisted(()=>{
 const query={eq:vi.fn(),select:vi.fn(),insert:vi.fn(),single:vi.fn()};
 query.eq.mockReturnValue(query);query.select.mockReturnValue(query);query.insert.mockReturnValue(query);
 return {query,getUser:vi.fn(),from:vi.fn((_table:string)=>query)};
});
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({auth:{getUser:db.getUser},from:db.from})}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));

const user={data:{user:{id:'owner-a'}},error:null};
const note={data:{id:'note-a'},error:null};
const body='Please explain the boundary case';
const guard=(noteId='note-a')=>({ownerId:'owner-a',generation:authGeneration(),noteId});
beforeEach(()=>{
 vi.clearAllMocks();publishAuth({id:'owner-a'});
 db.getUser.mockReset().mockResolvedValue(user);
 db.query.single.mockReset().mockResolvedValue(note);
});
afterEach(()=>publishAuth(null));

it('inserts a live comment for the captured owner and immutable note',async()=>{
 db.query.single.mockResolvedValueOnce(note).mockResolvedValueOnce({
  data:{no:9,body,status:'open',created_at:'2026-12-10T00:00:00Z',resolved_at:null},error:null,
 });
 const saved=await new LiveAdapter().addComment(42,body,guard());
 expect(saved).toMatchObject({no:9,body,status:'open'});
 expect(db.from.mock.calls).toEqual([['notes'],['card_comments']]);
 expect(db.query.eq.mock.calls).toEqual(expect.arrayContaining([['no',42],['user_id','owner-a'],['id','note-a']]));
 expect(db.query.insert).toHaveBeenCalledExactlyOnceWith({user_id:'owner-a',note_id:'note-a',body});
});

it('refuses another owner’s scope before looking up the current live user',async()=>{
 await expect(new LiveAdapter().addComment(42,body,{...guard(),ownerId:'owner-b'})).rejects.toMatchObject({code:'auth'});
 expect(db.getUser).not.toHaveBeenCalled();expect(db.from).not.toHaveBeenCalled();
});

it.each(['owner lookup','note lookup'])('rejects an account round trip during the live %s',async stage=>{
 let release!:()=>void;
 const held=new Promise<void>(resolve=>{release=resolve;});
 const lookup=stage==='owner lookup'?db.getUser:db.query.single;
 lookup.mockImplementationOnce(async()=>{await held;return stage==='owner lookup'?user:note;});
 const save=new LiveAdapter().addComment(42,body,guard());
 await vi.waitFor(()=>expect(lookup).toHaveBeenCalledOnce());
 publishAuth({id:'owner-b'});publishAuth({id:'owner-a'});release();
 await expect(save).rejects.toMatchObject({code:'auth'});
 expect(db.from).not.toHaveBeenCalledWith('card_comments');expect(db.query.insert).not.toHaveBeenCalled();
});

it('refuses a live lookup that returns a different note at the same number',async()=>{
 db.query.single.mockResolvedValueOnce({data:{id:'replacement-note'},error:null});
 await expect(new LiveAdapter().addComment(42,body,guard())).rejects.toMatchObject({code:'conflict'});
 expect(db.query.insert).not.toHaveBeenCalled();
});

it('records one matching guarded demo comment on its original card',async()=>{
 const api=new DemoAdapter(),{noteNo,noteId}=demoSeedFixture.notes[0].note;
 const saved=await api.addComment(noteNo,body,guard(noteId));
 expect((await api.getCard(noteNo)).comments.filter(entry=>entry.body===body)).toEqual([saved]);
});

it('leaves demo comments intact for a mismatched note or stale session generation',async()=>{
 const api=new DemoAdapter(),{noteNo,noteId}=demoSeedFixture.notes[0].note;
 const before=(await api.getCard(noteNo)).comments,original=guard(noteId);
 await expect(api.addComment(noteNo,body,guard(demoSeedFixture.notes[1].note.noteId))).rejects.toMatchObject({code:'conflict'});
 publishAuth({id:'owner-b'});publishAuth({id:'owner-a'});
 await expect(api.addComment(noteNo,body,original)).rejects.toMatchObject({code:'auth'});
 expect((await api.getCard(noteNo)).comments).toEqual(before);
});
