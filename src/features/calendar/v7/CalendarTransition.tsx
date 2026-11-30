import {AnimatePresence,motion,useIsPresent} from 'motion/react';
import type {ReactNode} from 'react';
import {distances,durations,easings} from '../../../ui/v7/motion';

type PaneMotion={swap:'earlier'|'later'|'view';reduced:boolean};
const variants={
 enter:({swap,reduced}:PaneMotion)=>({opacity:0,x:reduced||swap==='view'?0:(swap==='later'?1:-1)*distances.swapShift}),
 ready:({reduced}:PaneMotion)=>({opacity:1,x:0,transition:{duration:reduced?durations.reduced:durations.quick,ease:easings.enter}}),
 exit:({swap,reduced}:PaneMotion)=>({opacity:0,transition:{duration:reduced?durations.reduced:swap==='view'?durations.quick:durations.instant,ease:easings.exit}}),
};

function Pane({children,busy,transition}:{children:ReactNode;busy:boolean;transition:PaneMotion}){
 const present=useIsPresent();
 return <motion.div className="v7-cal-pane" data-exiting={!present||undefined} inert={!present||busy}
  aria-hidden={!present||undefined} aria-busy={busy||undefined} custom={transition}
  variants={variants} initial="enter" animate="ready" exit="exit">{children}</motion.div>;
}

export default function CalendarTransition({paneKey,busy,transition,children}:{
 paneKey:string|null;busy:boolean;transition:PaneMotion;children:ReactNode;
}){
 return <AnimatePresence initial={false} custom={transition}>
  {paneKey!==null&&<Pane key={paneKey} busy={busy} transition={transition}>{children}</Pane>}
 </AnimatePresence>;
}
