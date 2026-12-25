import {Component,createContext,lazy,Suspense,useContext,useLayoutEffect,useMemo,useRef,useState,type ComponentType,type ReactNode} from 'react';
import {Button} from '../../ui/v7/Controls';
import {Skeleton} from '../../ui/v7/SurfaceContent';
import {Sheet} from '../../ui/v7/Sheet';

export type OverlayFrameProps={
 title:ReactNode;eyebrow?:string;footer?:ReactNode;children?:ReactNode;dirty?:boolean;onBack?:()=>void;full?:boolean;
};
const FrameContext=createContext<((frame:Omit<OverlayFrameProps,'children'>)=>void)|null>(null);

/** A loaded step supplies content and controls to the already-open dialog. */
export function OverlayFrame({children,...frame}:OverlayFrameProps){
 const setFrame=useContext(FrameContext);
 useLayoutEffect(()=>{setFrame?.(frame);});
 return <>{children}</>;
}

class BodyBoundary extends Component<{children:ReactNode;fallback:ReactNode},{failed:boolean}> {
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true};}
 render(){return this.state.failed?this.props.fallback:this.props.children;}
}

export default function LazyOverlay<P extends object>({title,onClose,source,bodyProps,full,hideTitle,className,returnTarget,page,historyEntry}:{
 title:string;onClose:()=>void;source:{read:()=>Promise<{default:ComponentType<P>}>;peek?:()=>{default:ComponentType<P>}|undefined};bodyProps:P;
 full?:boolean;hideTitle?:boolean;className?:string;returnTarget?:()=>HTMLElement|null;historyEntry?:boolean;
 /** V12: the frames draw this overlay as a page with this parent line. */
 page?:string;
}){
 const [frame,setFrame]=useState<Omit<OverlayFrameProps,'children'>>({title});
 const panel=useRef<HTMLDivElement>(null),previousTitle=useRef(frame.title);
 const [version,setVersion]=useState(0);
 const [Body,setBody]=useState<ComponentType<P>>(()=>source.peek?.()?.default??lazy(source.read));
 // Frame updates refresh header/footer props without rendering the loaded editor again.
 const body=useMemo(()=> <FrameContext.Provider value={setFrame}><Body {...bodyProps}/></FrameContext.Provider>,[Body,bodyProps]);
 useLayoutEffect(()=>{
  const changed=previousTitle.current!==frame.title;
  previousTitle.current=frame.title;
  if(changed&&frame.onBack)panel.current?.closest('dialog[open]')?.querySelector<HTMLElement>('.v7-sheet-header [data-reading-anchor]')?.focus({preventScroll:true});
 },[frame.title,frame.onBack]);
 const retry=()=>{setFrame({title});setBody(lazy(source.read));setVersion(value=>value+1);};
 return <Sheet open title={frame.title} eyebrow={frame.eyebrow} onClose={onClose} footer={frame.footer}
  dirty={frame.dirty} onBack={frame.onBack} returnTarget={returnTarget} full={full??frame.full} hideTitle={hideTitle} className={className} page={page} historyEntry={historyEntry}>
  <BodyBoundary key={version} fallback={<div role="alert" className="v7-alert">
   <span>Couldn’t open {title}.</span><Button onClick={retry}>Retry</Button>
  </div>}>
   <Suspense fallback={<div className="v7-overlay-pending" role="group" aria-label={'Opening '+title} aria-busy="true"><Skeleton surface="sheet"/></div>}>
    <div ref={panel}>{body}</div>
   </Suspense>
  </BodyBoundary>
 </Sheet>;
}
