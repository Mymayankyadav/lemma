import {useLayoutEffect} from 'react';
import {surfaceBetaEnabled} from './surfaceBeta';

/** Retire the HTML splash before the replacement surface can be observed. */
export default function BootReady(){
 useLayoutEffect(()=>{
  const splash=document.querySelector<HTMLElement>('.lemma-splash');
  if(!splash)return;
  if(!surfaceBetaEnabled()){splash.remove();return;}
  splash.inert=true;
  splash.dataset.ready='true';
  const remove=()=>splash.remove();
  splash.addEventListener('transitionend',remove,{once:true});
  const timer=window.setTimeout(remove,250);
  return ()=>{splash.removeEventListener('transitionend',remove);window.clearTimeout(timer);};
 },[]);
 return null;
}
