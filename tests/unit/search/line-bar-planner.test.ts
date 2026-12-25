import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {availableWeek,calendarSuggestion} from '../../../src/features/search/line/barPlanner';
import {readForBar,tomorrowInstead} from '../../../src/features/search/line/readingWords';
import {recentSession} from '../../../src/ui/v7/recentScope';
import {writeDevicePref} from '../../../src/platform/device';
import {known} from '../actions/lines';
const {busy,blocks,entries,settings}=vi.hoisted(()=>({busy:vi.fn(),blocks:vi.fn(),entries:vi.fn(),settings:vi.fn()}));
vi.mock('../../../src/platform/port',()=>({platformPort:{native:async()=>({calendarBusy:busy})}}));
vi.mock('../../../src/platform/native',()=>({isNative:()=>true}));
vi.mock('../../../src/data',()=>({getApi:()=>({getSettings:settings})}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({listCalendarBlocks:blocks,listStudyEntries:entries})}));
const input={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed' as const,known:{...known,timer:null}};
const timer=readForBar('25 min on diagonal',input).parts[0];
const week=()=>availableWeek('2026-12-23',input.zone,recentSession());

beforeEach(()=>{
  history.replaceState({},'','/?demo=first-use');
  writeDevicePref('calendarSync',true);
  writeDevicePref('busyCalendars',['school']);
  settings.mockResolvedValue({planning:{window_start:'09:00',window_end:'17:00',gap_minutes:10}});
  entries.mockResolvedValue([]);
  blocks.mockResolvedValue([]);
  busy.mockResolvedValue({busy:[{start:Date.parse('2026-12-24T03:00:00Z'),end:Date.parse('2026-12-24T04:10:00Z')}]});
});
afterEach(()=>{
  vi.resetAllMocks();sessionStorage.clear();localStorage.clear();history.replaceState({},'','/');
});
it('uses the owner’s exact local week and selected native calendars, and strips private titles',async()=>{
  const result=await week();
  expect(busy).toHaveBeenCalledExactlyOnceWith({from:Date.parse('2026-12-23T18:30:00Z'),to:Date.parse('2026-12-30T18:30:00Z'),calendarIds:['school']});
  if (timer.action!=='timerStart') throw Error('Not a timer');
  const proposal=tomorrowInstead(timer,input,result);
  expect(proposal?.field?.detail).toBe('Diagonalization, tomorrow until 10:15');
  expect(calendarSuggestion(timer,proposal!.placement!,input.zone)).toMatchObject({
    action:'blockAdd',values:{date:'2026-12-24',time:'09:50',title:'Diagonalization',minutes:25,kind:'study'}});
  expect(result?.blocks?.[0]).toMatchObject({kind:'busy',title:'Busy'});
});
it('suppresses the row on failed or invalid phone calendar reads and invalid planner settings',async()=>{
  busy.mockRejectedValueOnce(Error('No permission'));
  expect(await week()).toBeNull();
  busy.mockResolvedValueOnce({busy:[{start:2,end:1}]});
  expect(await week()).toBeNull();
  settings.mockResolvedValueOnce({planning:{window_start:'noon'}});
  expect(await week()).toBeNull();
  entries.mockRejectedValueOnce(Error('not loaded'));
  expect(await week()).toBeNull();
});
it('never reads another session, and avoids the phone when sync is off',async()=>{
  expect(await availableWeek('2026-12-23',input.zone,'another')).toBeNull();
  expect(blocks).not.toHaveBeenCalled();
  writeDevicePref('calendarSync',false);
  expect((await week())?.blocks).toHaveLength(0);
  expect(busy).not.toHaveBeenCalled();
});
