import {beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:'owner-a',open:vi.fn()}));
vi.mock('../../../src/ui/v7/recentScope',()=>({recentSession:()=>state.session}));
vi.mock('../../../src/app/line/barText',()=>({openBar:state.open}));
beforeEach(()=>{vi.resetModules();state.session='owner-a';state.open.mockReset().mockReturnValue(true);});

describe('notes open readings, never tasks',()=>{
  it('delivers the complete text to the mounted reading exactly once',async()=>{
    const {registerNotesReading,openNotesReading}=await import('../../../src/features/search/line/noteReadings');
    const show=vi.fn(),release=registerNotesReading(show);
    expect(openNotesReading('todo: Call Mum\ntodo: Read chapter 2')).toBe(true);
    expect(show).toHaveBeenCalledExactlyOnceWith('todo: Call Mum\ntodo: Read chapter 2');
    expect(state.open).not.toHaveBeenCalled();release();
  });
  it('marks the same pending draft as pasted once after the bar loads',async()=>{
    const {registerNotesReading,openNotesReading}=await import('../../../src/features/search/line/noteReadings');
    const text='todo: Write the proof\ntodo: Book the room';
    expect(openNotesReading(text)).toBe(true);
    expect(state.open).toHaveBeenCalledExactlyOnceWith(text);
    const show=vi.fn();registerNotesReading(show,value=>value===text)();registerNotesReading(show,()=>true)();
    expect(show).toHaveBeenCalledExactlyOnceWith(text);
  });
  it('does not replace a newer draft or cross an account boundary',async()=>{
    const {registerNotesReading,openNotesReading}=await import('../../../src/features/search/line/noteReadings');
    openNotesReading('todo: Old text');
    const show=vi.fn();registerNotesReading(show,()=>false)();
    expect(show).not.toHaveBeenCalled();
    openNotesReading('todo: Private to A');state.session='owner-b';registerNotesReading(show,()=>true)();
    expect(show).not.toHaveBeenCalled();
  });
  it('returns failure and keeps no pending text when no bar can open',async()=>{
    const {registerNotesReading,openNotesReading}=await import('../../../src/features/search/line/noteReadings');
    state.open.mockReturnValue(false);expect(openNotesReading('todo: Try later')).toBe(false);
    const show=vi.fn();registerNotesReading(show,()=>true)();expect(show).not.toHaveBeenCalled();
  });
  it('forgets pending text when its notebook closes or the account changes',async()=>{
    const {registerNotesReading,openNotesReading,clearPendingNotesReading}=await import('../../../src/features/search/line/noteReadings');
    const show=vi.fn();openNotesReading('todo: A private note');clearPendingNotesReading('owner-a');
    registerNotesReading(show,()=>true)();expect(show).not.toHaveBeenCalled();
    openNotesReading('todo: Another private note');
    const {publishAuth}=await import('../../../src/data/authBoundary');publishAuth({id:'a-new-owner'});
    registerNotesReading(show,()=>true)();expect(show).not.toHaveBeenCalled();
  });
});
