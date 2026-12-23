import {beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:'session-a',binding:{owner:'a',key:'a:session-a'} as {owner:string;key:string}|null,
  signedOut:false,changed:()=>{}}));
vi.mock('../../../src/ui/v7/recentScope',()=>({recentSession:()=>state.session}));
vi.mock('../../../src/data/authBoundary',()=>({authSignedOut:()=>state.signedOut}));
vi.mock('../../../src/data/outbox',()=>({outboxBinding:()=>state.binding}));
vi.mock('../../../src/data/deviceSession',()=>({subscribeDeviceSession:(fn:()=>void)=>{state.changed=fn;return()=>{};}}));
beforeEach(()=>{vi.resetModules();localStorage.clear();state.session='session-a';state.binding={owner:'a',key:'a:session-a'};state.signedOut=false;});

describe('Leave them on this device',()=>{
  it('retains all 200 opaque choices after reopening and stores no note text',async()=>{
    const choices=await import('../../../src/features/search/line/noteChoices');
    const ids=Array.from({length:200},(_,i)=>'thought:'+i);
    choices.leaveNotes(ids);vi.resetModules();
    const reopened=await import('../../../src/features/search/line/noteChoices');
    expect([...reopened.notesLeft()]).toEqual(ids);
    expect(Object.values(localStorage).join('')).not.toContain('Call Mum');
  });
  it('does not read another owner and clears the old session when identity changes',async()=>{
    const {leaveNotes,notesLeft}=await import('../../../src/features/search/line/noteChoices');
    leaveNotes(['capture:a']);state.session='session-b';state.binding={owner:'b',key:'b:session-b'};state.changed();
    expect([...notesLeft()]).toEqual([]);expect(localStorage.getItem('lemma.notes.left.v1:a:session-a')).toBeNull();
  });
  it('clears choices on signout and rejects a stale mounted page',async()=>{
    const {leaveNotes}=await import('../../../src/features/search/line/noteChoices');
    leaveNotes(['thought:a']);state.signedOut=true;state.binding=null;state.session='signed-out';state.changed();
    expect(localStorage.length).toBe(0);expect(()=>leaveNotes(['thought:b'],'session-a')).toThrow('Reopen');
  });
});
