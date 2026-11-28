import {type ReactNode} from 'react';
import {useLocation,useNavigationType} from 'react-router';
import {AnimatePresence,motion,useReducedMotion} from 'motion/react';
import TabBar from './TabBar';
import V6Header from './V6Header';
import FocusAccessorySlot from './FocusAccessorySlot';
import OfflineBanner from './OfflineBanner';
import BootReady from './BootReady';
import LegacyStyles from './LegacyStyles';
import DemoChip from './DemoChip';
import {Ground} from '../ui/Ground';
import {GraphSketch} from '../ui/backgrounds/graph/GraphSketch';
import {easeOut} from '../ui/motion';

const tabPaths=new Set(['/','/projects','/review','/insights']);

export default function LegacyShell({children,v6}:{children:ReactNode;v6:boolean}){
 const location=useLocation(),back=useNavigationType()==='POP',reduce=!!useReducedMotion();
 const showTabs=v6?location.pathname!=='/sign-in':tabPaths.has(location.pathname);
 const fullBleed=location.pathname==='/atlas'&&(!v6||new URLSearchParams(location.search).get('view')==='map');
 const inboxActions=v6&&location.pathname==='/proposals';
 return <LegacyStyles><BootReady/><OfflineBanner/><Ground lamp={location.pathname==='/atlas'?'none':location.pathname.startsWith('/review')?'tr':'tl'} deep={location.pathname==='/atlas'}/>
 {fullBleed&&!v6&&<DemoChip floating/>}
 <main id="main-content" className={fullBleed?(v6?'v6-atlas-shell relative flex h-dvh w-full flex-col overflow-hidden pb-[calc(var(--tab)+env(safe-area-inset-bottom))] [&>div]:min-h-0 [&>div]:flex-1 [&>div>main]:!h-full':'relative min-h-dvh w-full overflow-hidden'):'relative mx-auto min-h-dvh max-w-[528px] px-6 pt-[calc(max(env(safe-area-inset-top),12px)+16px)] '+(inboxActions?'pb-[calc(var(--tab)+env(safe-area-inset-bottom)+112px)]':showTabs?'pb-[calc(var(--tab)+env(safe-area-inset-bottom)+24px)]':'pb-6')}>
 {!fullBleed&&!v6&&<DemoChip/>}
 {v6&&location.pathname!=='/sign-in'&&<V6Header pathname={location.pathname}/>}
 {!fullBleed&&<GraphSketch path={location.pathname}/>}
 {fullBleed||reduce?<div key={location.pathname}>{children}</div>:<AnimatePresence key={fullBleed?'atlas':'standard'} mode="wait" initial={false}>
 <motion.div key={location.pathname} initial={showTabs?{opacity:0,y:8}:{opacity:0,x:back?-30:'24%'}}
 animate={{opacity:1,x:0,y:0,scale:1,filter:'brightness(1)'}}
 exit={showTabs?{opacity:0,y:-8}:{opacity:0,x:back?'24%':-14,scale:0.94,filter:'brightness(0.6)'}}
 transition={{duration:showTabs?0.2:0.36,ease:easeOut}}>{children}</motion.div>
 </AnimatePresence>}</main>
 {v6&&showTabs&&<FocusAccessorySlot/>}
 {showTabs&&<TabBar/>}</LegacyStyles>;
}
