import {useLayoutEffect,useRef,type ComponentPropsWithoutRef} from 'react';
import './dock.css';
import {observeBottomBar} from './bottomChrome';

type Props = ComponentPropsWithoutRef<'div'> & {inset?: 'page' | 'edge';navigation?:boolean};

export function Dock({className,inset='page',navigation=false,...props}:Props){
 const bar=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>bar.current?observeBottomBar(bar.current):undefined,[]);
 return <>
  {navigation&&<div className="v7-dock-fade" aria-hidden="true"/>}
  <div ref={bar} data-surface-role="S1" data-v7-layer="overlay" {...props} className={['v7-pinned-dock',className].filter(Boolean).join(' ')} data-inset={inset} data-v7-navigation={navigation||undefined}/>
 </>;
}
