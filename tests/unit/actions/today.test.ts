import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {mayEnter,run,runAll} from '../../../src/actions/run';
import {addsToToday} from '../../../src/actions/today';
import {getTaskApi} from '../../../src/data/tasks';
import {preview} from '../../../src/features/search/line/readingWords';
import {known} from './lines';

const day=vi.hoisted(()=>({performTodayLimit:vi.fn(),endRestDay:vi.fn()}));
vi.mock('../../../src/features/home/line/restDay',()=>day);
const input={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known:{...known,timer:null}} as const;
const context={getLocation:()=>input.page,navigate:vi.fn(),zone:input.zone,now:()=>new Date(input.clock)};
const first=(line:string)=>read(line,input).parts[0];
const previous=location.href;
beforeEach(()=>{
  history.replaceState({},'', '/?demo=first-use&flags=lineLook');
  sessionStorage.clear();
});
afterEach(()=>{
  history.replaceState({},'',previous);
  sessionStorage.clear();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('day choices at the bar',()=>{
  it('offers a limit on Today, and an explicit rest day on any page',()=>{
    for (const page of ['/','/?view=list','/?demo=first-use']) {
      const reading=read('I only have two hours',{...input,page});
      expect(reading.parts[0]).toMatchObject({action:'todayLimit',values:{minutes:120,date:'2026-12-23'}});
      expect(preview(reading,input)).toMatchObject({button:'Set it',rows:[{title:'Two hours today'}]});
      expect(mayEnter(reading)).toBe(true);
      expect(mayEnter({...reading,source:'pasted'})).toBe(false);
    }
    for (const page of ['/','/calendar','/life','/tasks','/p/topology','/?view=aim']) {
      const reading=read('Take today off',{...input,page});
      expect(reading.parts[0]).toMatchObject({action:'takeTodayOff',values:{minutes:0}});
      expect(mayEnter(reading)).toBe(false);
      expect(preview(reading,input)).toMatchObject({button:'Take today off',enter:'focus'});
      if (page!=='/') expect(read('I have 30 minutes',{...input,page}).parts.map(p=>p.action)).not.toContain('todayLimit');
    }
    expect(first('until 6')).toMatchObject({action:'todayLimit',values:{minutes:499}});
    expect(first('25 min').action).toBe('timerStart');
    expect(day.performTodayLimit).not.toHaveBeenCalled();
  });
  it('refuses an unconfirmed day off, a changed day, different owner and invalid duration before writing',async()=>{
    const off=first('take today off');
    await expect(run(off,context)).rejects.toMatchObject({why:'not-allowed'});
    const limit=first('I only have two hours');
    await expect(run(limit,{...context,now:()=>new Date('2026-12-23T19:00:00Z')})).rejects.toMatchObject({why:'changed'});
    await expect(run(limit,{...context,current:()=>false})).rejects.toMatchObject({why:'changed'});
    await expect(run(limit,{...context,getLocation:()=>'/calendar'})).rejects.toMatchObject({why:'changed'});
    await expect(run({...limit,action:'todayLimit',values:{minutes:0,date:'2026-12-23'}},context)).rejects.toMatchObject({why:'not-allowed'});
    await expect(runAll([limit,off],{...context,confirmed:true})).rejects.toMatchObject({why:'not-allowed'});
    expect(day.performTodayLimit).not.toHaveBeenCalled();
  });
  it('requires a dedicated yes, then presents one undo for the whole operation',async()=>{
    const undo=vi.fn(async()=>{}),preflight=vi.fn(async()=>{});
    day.performTodayLimit.mockResolvedValue({title:'Today is off',detail:'Four things go to tomorrow',undo,preflight});
    const part=first('Take today off');
    const [a,b]=await Promise.all([run(part,{...context,confirmed:true}),run(part,{...context,confirmed:true})]);
    expect(day.performTodayLimit).toHaveBeenCalledOnce();
    expect(day.performTodayLimit).toHaveBeenCalledWith(0,expect.objectContaining({clock:context.now(),zone:input.zone}));
    expect(a).toMatchObject({title:'Today is off',detail:'Four things go to tomorrow'});
    await Promise.all([a.undo!(),b.undo!()]);
    expect(preflight).toHaveBeenCalledOnce();
    expect(undo).toHaveBeenCalledOnce();
  });
  it('recognizes today work without ending rest for an unrelated entry or a future plan',()=>{
    for(const line of ['task finish the proof today','dentist today at 4','25 min','studied 40 min']) {
      expect(addsToToday(first(line),'2026-12-23',input.zone),line).toBe(true);
    }
    for(const line of ['task finish the proof tomorrow','task finish the proof','note finish the proof','chai 40 cash','studied 40 min yesterday']) {
      expect(addsToToday(first(line),'2026-12-23',input.zone),line).toBe(false);
    }
  });
  it('checks the rest transition before removing new work, then restores the day with one undo',async()=>{
    const api=getTaskApi();
    const preflight=vi.fn(async()=>{}).mockRejectedValueOnce(Error('The plan changed.'));
    const undo=vi.fn(async()=>{});
    day.endRestDay.mockResolvedValue({preflight,undo});
    const state=async()=> (await api.listTasks()).items.map(item=>item.title);
    const before=await state();
    const result=await run(first('task finish the proof today'),context);
    expect(day.endRestDay).toHaveBeenCalledOnce();
    const after=await state();
    expect(after).toContain('Finish the proof');
    await expect(result.undo!()).rejects.toThrow('The plan changed.');
    expect(await state()).toEqual(after);
    expect(undo).not.toHaveBeenCalled();
    await result.undo!();
    expect(await state()).toEqual(before);
    expect(undo).toHaveBeenCalledOnce();
  });
  it('does not retain new work when ending the rest day failed',async()=>{
    day.endRestDay.mockRejectedValue(Error('Could not restore the day.'));
    const api=getTaskApi();
    const state=async()=> (await api.listTasks()).items.map(item=>item.title);
    const before=await state();
    await expect(run(first('task finish the proof today'),context)).rejects.toThrow('Could not restore the day.');
    expect(await state()).toEqual(before);
  });
});
