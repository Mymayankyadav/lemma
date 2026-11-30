import {createLazyModule,lazyFromModule} from '../../../app/lazyModule';

export const calendarTransitionChunk=createLazyModule(()=>import('./CalendarTransition'));
export const AnimatedCalendarTransition=lazyFromModule(calendarTransitionChunk.read);
