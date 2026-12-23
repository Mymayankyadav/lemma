import {getMode} from '../data/mode';
import {warmCoreData} from '../data';
import {warmStudyData} from '../data/study';
import {warmCalendarData} from '../data/warmCalendarData';
import {isFlagOn} from '../flags';
import {linePageFor} from './line/pages';
import {v7Screen} from './v7Kit';
import {routeModule} from './v7/routeScreens';
import {v7ShellChunk} from './shellChunks';
import {baseSurfaceMotionEnabled} from './surfaceBeta';
import {calendarTransitionChunk} from '../features/calendar/v7/transitionChunk';

/** Request the first destination and its data implementation alongside React. */
export function warmInitialRoute(){
 const mode=getMode(),screen=v7Screen();
 const path=location.hash.slice(1).split(/[?#]/,1)[0]||'/';
 const standalone=screen==='pad'||screen==='sign-in'||screen==='welcome'||screen==='kit';
 const line=linePageFor(path,location.hash.split('?')[1]??'');
 if(line)line.chunk.warm();
 else if(screen)routeModule(path)?.warm();
 if(screen==='calendar'&&baseSurfaceMotionEnabled())calendarTransitionChunk.warm();
 if(mode==='live'&&screen!=='pad'||mode==='demo'&&!standalone)warmCoreData(mode);
 if(!isFlagOn('v7Shell')||standalone)return;
 v7ShellChunk.warm();
 warmStudyData(mode);
 if(screen==='today'||screen==='calendar')warmCalendarData(mode,screen==='today');
 if(mode==='demo'&&isFlagOn('examMode'))void import('../data/exam/home-demo').catch(()=>undefined);
}
