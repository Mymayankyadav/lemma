import {createLazyModule,lazyFromModule} from '../lazyModule';
import {v7ScreenFor,type V7Screen} from '../v7Kit';
import {readerEnabled} from '../../features/reader/library/entry';
import {v8WorkspaceNavigationEnabled} from './routeKinds';

export const v7Modules={
 study:createLazyModule(()=>import('../../features/study-hub/StudyLanding')),
 today:createLazyModule(()=>import('../../features/home/v7/V7Today')),
 focus:createLazyModule(()=>import('../../features/focus/v7/FocusV7')),
 paths:createLazyModule(()=>import('../../features/projects/v7/PathsV7')),
 path:createLazyModule(()=>import('../../features/project/v7/V7Path')),
 checkpoint:createLazyModule(()=>import('../../features/checkpoint/v7/CheckpointV7')),
 tutor:createLazyModule(()=>import('../../features/tutor/TutorPage')),
 settings:createLazyModule(()=>import('../../features/settings/v7/SettingsV7')),
 calendar:createLazyModule(()=>import('../../features/calendar/v7/V7CalendarDay')),
 review:createLazyModule(()=>import('../../features/review/v7/ReviewHubV7')),
 reviewRun:createLazyModule(()=>import('../../features/review-run/v7/ReviewRoundV7')),
 reviewDone:createLazyModule(()=>import('../../features/review-done/v7/RoundCompleteV7')),
 progress:createLazyModule(()=>import('../../features/insights/v7/ProgressV7')),
 cards:createLazyModule(()=>import('../../features/cards/v7/CardsV7')),
 card:createLazyModule(()=>import('../../features/card/v7/CardV7')),
 atlas:createLazyModule(()=>import('../../features/atlas/v7/AtlasV7')),
 session:createLazyModule(()=>import('../../features/session/v7/SessionV7')),
 inbox:createLazyModule(()=>import('../../features/proposals/v7/InboxV7')),
 proposal:createLazyModule(()=>import('../../features/plan-proposal/v7/PlanProposalV7')),
 signIn:createLazyModule(()=>import('../../features/sign-in/v7/SignInV7')),
 kit:createLazyModule(()=>import('../../features/kit/V7Page')),
 log:createLazyModule(()=>import('../../features/time-log/v7/TimeLogV7')),
 closeDay:createLazyModule(()=>import('../../features/ritual/v7/CloseDayV7')),
 practice:createLazyModule(()=>import('../../features/practice/v7/PracticeV7')),
 tasks:createLazyModule(()=>import('../../features/tasks/v7/TasksV7')),
 readerLibrary:createLazyModule(()=>import('../../features/reader/library/Page')),
 browser:createLazyModule(()=>import('../../features/browser-hub/Page')),
 more:createLazyModule(()=>import('../../features/browser-hub/More')),
 notebook:createLazyModule(()=>import('../../features/browser-hub/Notebook')),
 availability:createLazyModule(()=>import('../../features/browser-hub/Availability')),
};

export const ReviewRoundScreen=lazyFromModule(v7Modules.reviewRun.read);
export const PathScreen=lazyFromModule(v7Modules.path.read);
export const PathsScreen=lazyFromModule(v7Modules.paths.read);
export const CardsScreen=lazyFromModule(v7Modules.cards.read);
export const CardScreen=lazyFromModule(v7Modules.card.read);

/** Warm the exact chunk the route will need when an input signals intent. */
export function warmV7Screen(screen:keyof typeof v7Modules):void{
 v7Modules[screen].warm();
}

const screenChunks:Partial<Record<V7Screen,keyof typeof v7Modules>>={
 study:'study',today:'today',paths:'paths',review:'review',calendar:'calendar',progress:'progress',
 inbox:'inbox',cards:'cards',atlas:'atlas',tasks:'tasks',practice:'practice',log:'log',settings:'settings',
 path:'path',checkpoint:'checkpoint',tutor:'tutor',card:'card','plan-proposal':'proposal',session:'session',
 focus:'focus','review-run':'reviewRun','review-done':'reviewDone','close-day':'closeDay',
 'sign-in':'signIn',kit:'kit',
};

export function routeModule(path:string){
 if(v8WorkspaceNavigationEnabled()){
  if(path==='/browser')return v7Modules.browser;
  if(path==='/more')return v7Modules.more;
  if(path==='/more/notebook')return v7Modules.notebook;
  if(path.startsWith('/more/availability/'))return v7Modules.availability;
 }
 if(path==='/read'&&readerEnabled())return v7Modules.readerLibrary;
 const screen=v7ScreenFor(path);
 const chunk=screen&&screenChunks[screen];
 return chunk?v7Modules[chunk]:undefined;
}
