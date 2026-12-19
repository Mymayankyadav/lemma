import {expect,type Page} from '@playwright/test';
import {setBetaTesting} from './beta';
import {liveTutorFixtureResponse,prepareLiveTutor} from './live-tutor';
import {DATE,NOW} from '../v7-scenes';

/** OS-F9: the live-mode Today of v8-today.spec.ts (its fixture: a boot snapshot, Needs you rows, 20 cards due), opened with the
 *  v12 look. `family: 'today-loading'` holds life_workspace_boot until `releaseBoot()` so the loading Today can be looked at. */
export type Family = 'today-after'|'today-connected'|'today-empty'|'today-loading'|'today-error'|'life-today-hidden';
const zone = 'Asia/Kolkata';
const deadline = 'Problem set 6';
const approvalHost = 'lemma-notes.example';


export async function openLiveToday(page:Page, {family='today-after',scheme='light'}:{
 family?:Family; scheme?:'light'|'dark';
}={}) {
 const empty = family==='today-empty';
 const connected = family==='today-connected'||family==='life-today-hidden';
 const {payload,projectId,cpId} = await prepareLiveTutor(page,true,{id:'99999999-9999-4999-8999-999999999999',setupZone:zone});
 const settings = payload['rpc/bootstrap'] as Record<string,unknown>;
 settings.time_zone=zone;
 const project = {id:projectId,slug:'logic',title:'Logic',goal:'Study implications',status:'active',style:'socratic',
  done:0,total:1,subject:{name:'Logic',glyph:'∫',hue:'amber'},current:{code:'CP1',title:'Implications',step:0,stepsTotal:1}};
 const checkpoint = {id:cpId,code:'CP1',title:'Implications',project_id:projectId,position:1,
  status:'in_progress',plan_state:'active',current_step_text:'Prove the converse'};
 const starts = `${DATE}T15:00:00+05:30`, ends = `${DATE}T15:45:00+05:30`;
 const block = {id:'77777777-7777-4777-8777-777777777777',title:'Analysis practice',starts_at:starts,ends_at:ends,
  status:'planned',kind:'study',project_id:projectId,checkpoint_id:cpId,subject_id:null,session_id:null,time_zone:zone,version:1};
 const expiry = `${DATE}T15:20:00+05:30`;
 const needsYou = {approvals:connected?[{id:'52100000-0000-4000-8000-000000000001',requestId:'52100000-0000-4000-8000-000000000002',
  sessionId:'52100000-0000-4000-8000-000000000003',host:approvalHost,request:'Read-only access to the analysis notes',expiresAt:expiry}]:[],
  drive:[{id:'52100000-0000-4000-8000-000000000004',task:'Check the analysis reading list',expiresAt:expiry}],
  bills:[{id:'52100000-0000-4000-8000-000000000005',label:'Electricity',dueOn:'2026-11-11',amountMinor:124000,version:1}],
  mailDeadlines:[{id:'52100000-0000-4000-8000-000000000006',title:deadline,detail:'Submission closes Wednesday',
   at:'2026-11-11T17:00:00+05:30',scheduleDate:null}],research:[],
  reading:{id:'52100000-0000-4000-8000-000000000007',title:'Topology notes',sectionId:'section-2',layer:'original'},
 };
 const home = {projects:empty?[]:[project],resume:null,due:empty?0:23,pendingProposals:empty?0:6,exam:{sittings:[]},
  life:empty?null:{rows:[{id:'delivery',kind:'delivery',title:'Notebook delivery',detail:'',at:null,minutes:null}]},
  money:empty?null:{hidden:false,blurAmounts:true,asOf:NOW.toISOString()},needsYou:empty?undefined:needsYou,
  todayWorkspace:{day:DATE,zone,blocks:empty?[]:[block],entries:[],active:null,topics:[],tasks:[],closed:false,
   lateDeadlines:0,planReleased:true,weekdaysConfigured:!empty,reviewOpen:false,reviewProjects:empty?[]:Array(20).fill('logic'),
   subjects:[],checkpointSources:{checkpoints:empty?[]:[checkpoint],cpConcepts:[],prereqs:[]}},
 };
 const device = {id:'88888888-8888-4888-8888-888888888888'};
 payload['rpc/life_workspace_home']=home;
 payload['rpc/life_workspace_boot']={home,settings,device,commands:[],checkpoint:120};
 payload['rpc/register_app_device']=device;
 payload['rpc/device_commands_recoverable']=[];
 payload['rpc/changes_since']={changes:[],nextCursor:120,reset:false};

 let releaseBoot = () => {};
 const boot = family==='today-loading'?new Promise<void>(resolve=>{releaseBoot=resolve;}):Promise.resolve();
 const requests:string[]=[];
 let failRefresh=false;
 await page.route('**/rest/v1/**',async route=>{
  const request=route.request(),resource=new URL(request.url()).pathname.split('/rest/v1/')[1];
  requests.push(resource);
  if (resource==='rpc/life_workspace_boot') await boot;
  if (resource==='rpc/life_workspace_setup') return route.fulfill({json:settings});
  if (resource==='rpc/life_workspace_home'&&failRefresh) {
   return route.fulfill({status:503,json:{code:'fixture_unavailable',message:'Unavailable'}});
  }
  return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)});
 });
 await page.route('**/functions/v1/**',route=>{
  const endpoint=new URL(route.request().url()).pathname;
  requests.push(endpoint);
  return route.fulfill({json:endpoint.endsWith('/mcp/agenda')?{released:true,agenda:null}:{}});
 });
 await setBetaTesting(page);
 await page.emulateMedia({colorScheme:scheme,reducedMotion:'reduce'});
 await page.addInitScript(({mode,hideLife})=>{
  localStorage.setItem('lemma.ui',JSON.stringify({mode}));
  localStorage.setItem('lemma.life.hide-on-today',hideLife?'1':'0');
 },{mode:scheme==='light'?'day':'night',hideLife:family==='life-today-hidden'});
 await page.clock.install({time:NOW});
  const flags=`v7Shell,v6Shell,life,money,reader,v8Look,v12Look,-universalSearch`;
 await page.goto(`/lemma/?demo=0&flags=${flags}#/`);
 await expect(page.getByRole('main',{name:'Today',exact:true})).toBeVisible();
 return {
  requests,releaseBoot,
  async failNextRefresh() {
   failRefresh=true;
   const refresh=page.waitForRequest(request=>request.url().endsWith('/rpc/life_workspace_home'));
   await page.clock.fastForward(30_100);
   await refresh;
   await expect(refreshError(page)).toBeVisible();
  },
  recover(title:string) {
   needsYou.mailDeadlines[0].title=title;
   failRefresh=false;
  },
 };
}

