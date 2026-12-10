import {QueryClient} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {createDemoGoalApi} from '../../../src/data/study-goals/demo';
import type {StudyApi,StudyEntryRecord} from '../../../src/data/study/contract';
import type {GoalApi,GoalRecord} from '../../../src/data/study-goals/contract';
import {goalSavedMinutes} from '../../../src/features/progress-v6/goal-model';
import {warmProgress} from '../../../src/features/insights/v7/ProgressV7';

const fx=vi.hoisted(()=>({study:null as StudyApi|null,goals:null as GoalApi|null}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker'}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>fx.study}));
vi.mock('../../../src/data/study-goals',()=>({getGoalApi:()=>fx.goals}));
vi.mock('../../../src/data/hooks',()=>({insightQuery:()=>({queryKey:['insights'],queryFn:async()=>({})})}));

let cache:QueryClient;
beforeEach(()=>{
 vi.useFakeTimers({toFake:['Date'],now:new Date('2026-12-01T12:00:00Z')});
 sessionStorage.clear();localStorage.clear();
 fx.study=createDemoStudyApi(true);fx.goals=createDemoGoalApi(true);
 cache=new QueryClient({defaultOptions:{queries:{retry:false}}});
});
afterEach(()=>{cache.clear();vi.restoreAllMocks();vi.useRealTimers();});
async function read(){
 await warmProgress(cache,'owner','?range=7','UTC');
 const result=cache.getQueriesData<{entries:StudyEntryRecord[];goalEntries:StudyEntryRecord[];goals:GoalRecord[];goalReadFailed:boolean;readAt:string}>({queryKey:['progress-study']});
 expect(result).toHaveLength(1);
 return result[0][1]!;
}
const addGoal=(startDate:string,endDate:string,timeZone:string,subjectId:string|null=null)=>fx.goals!.createGoal({period:'custom',startDate,endDate,timeZone,subjectId,targetMinutes:60});

it('joins overlapping owner-local goal windows without reading unrelated gaps or charting historical study',async()=>{
 await addGoal('2026-01-01','2026-01-03','UTC');
 const {record:may}=await addGoal('2026-05-29','2026-05-31','America/Los_Angeles');
 await addGoal('2026-05-30','2026-05-31','UTC','other-synthetic-subject');
 await fx.study!.createManualStudyEntry({intent:'Late Sunday',intervals:[
  {kind:'focus',start:'2026-06-01T06:50:00Z',end:'2026-06-01T07:15:00Z'},
 ]});
 const list=vi.spyOn(fx.study!,'listStudyEntries');
 const data=await read();
 expect(list).toHaveBeenCalledTimes(3);
 expect(list).toHaveBeenCalledWith({start:'2026-01-01T00:00:00.000Z',end:'2026-01-04T00:00:00.000Z'});
 expect(list).toHaveBeenCalledWith({start:'2026-05-29T07:00:00.000Z',end:'2026-06-01T07:00:00.000Z'});
 expect(data.entries).toHaveLength(0);
 expect(data.goalEntries).toHaveLength(1);
 expect(goalSavedMinutes(data.goalEntries,may,data.readAt)).toBe(10);
});

it('keeps chart records available when only a historical read fails, and retries the incomplete goal page',async()=>{
 await addGoal('2026-01-01','2026-12-31','UTC');
 await fx.study!.createManualStudyEntry({intent:'Recent study',intervals:[
  {kind:'focus',start:'2026-12-01T09:00:00Z',end:'2026-12-01T09:12:00Z'},
 ]});
 const list=fx.study!.listStudyEntries.bind(fx.study);
 const spy=vi.spyOn(fx.study!,'listStudyEntries').mockImplementation(range=>
  range.start.startsWith('2026-01')?Promise.reject(new Error('History offline')):list(range));
 const failed=await read();
 expect(failed.entries).toHaveLength(1);
 expect(failed.goalReadFailed).toBe(true);
 spy.mockRestore();
 await cache.invalidateQueries({queryKey:['progress-study']});
 const recovered=await read();
 expect(recovered.goalReadFailed).toBe(false);
 expect(recovered.goals).toHaveLength(1);
 expect(goalSavedMinutes(recovered.goalEntries,recovered.goals[0],recovered.readAt)).toBe(12);
});
