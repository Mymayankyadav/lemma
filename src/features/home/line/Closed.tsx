import {useEffect,useRef,useState} from 'react';
import {LinePage} from '../../../app/line/Page';
import {Button,IconButton,KolamLine} from '../../../ui/line';
import {partMotion} from '../../../ui/line/motion';
import {motionTable} from '../../../ui/line/motionTable';
import {closedWords,type Results} from './closeLines';
import {weekday} from './dayRows';
import './close.css';

type Props={date:string;results:Results;tomorrow:string;leave:()=>void;share:()=>void;
  animate?:boolean;reader?:boolean;shareError?:boolean};

// The ground and controls stay on the night scene. The closing field keeps the chosen theme's hibiscus.
function fieldTheme(){
  return typeof document!=='undefined'&&['warm-paper','catppuccin-latte'].includes(document.documentElement.dataset.colourTheme??'warm-paper')
    ?'warm-paper':undefined;
}

const openingTime=motionTable['close.day:big.o'].start;
const reduce=()=>!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.reduceEffects==='true';

export function Closing({total,moving=false}:{total:number;moving?:boolean}){
  const dots=Math.max(1,Math.min(60,total));
  return <LinePage className={moving?'ln-closing ln-closing-moving':'ln-closing'} label="Closing"  scene="night">
    <div data-v8-theme={fieldTheme()} style={moving?{animation:partMotion('close.day','ln-open-field')}:undefined}>
      <KolamLine total={dots} done={dots} ground="closing" label={false} width={342} height={360}
      unit={dots<=13?51:undefined} stroke={5.2} dot={4.8}/></div>
  </LinePage>;
}

export function Closed({date,results,tomorrow,leave,share,animate,reader,shareError}:Props) {
  const words=closedWords(results);
  const dots=Math.max(1,Math.min(60,results.total));
  const [opening,setOpening]=useState(()=>!!animate&&!reduce());
  const [exit,setExit]=useState(false);
  const [touched,touch]=useState(false);
  const click=useRef(leave);
  click.current=leave;
  useEffect(()=>{
    if(!opening)return;
    const timer=setTimeout(()=>setOpening(false),openingTime);
    return ()=>clearTimeout(timer);
  },[opening]);
  useEffect(()=>{
    if(exit){
      const timing=motionTable['close.night:k.g'];
      const reduced=reduce();
      const finish=setTimeout(()=>click.current(),reduced?0:timing.start+timing.ms);
      return ()=>clearTimeout(finish);
    }
    // The user has all the time they need when the host has not reported spoken feedback.
    if(touched)return;
    const timer=reader===false?setTimeout(()=>setExit(true),8000):undefined;
    const stop=()=>touch(true);
    for(const type of ['pointerdown','focusin','keydown','visibilitychange'])document.addEventListener(type,stop);
    return ()=>{
      clearTimeout(timer);
      for(const type of ['pointerdown','focusin','keydown','visibilitychange'])document.removeEventListener(type,stop);
    };
  },[reader,touched,exit]);
  if(opening)return <Closing total={dots} moving/>;
  // The settled page continues each track on the same clock as the opening frame.
  const track=(key:keyof typeof motionTable,name:string)=>motion?{animation:partMotion(key,name),
    animationDelay:(motionTable[key].start-(exit?0:openingTime))+'ms'}:undefined;
  const scene=exit?'close.night':'close.day';
  const motion=exit||animate;
  const title=weekday(date)+', closed.';
  return <LinePage label={title} scene="night" bar={false} places={false} className="ln-closed">
    <div className="ln-closed-field" data-v8-theme={fieldTheme()} aria-hidden="true"
      style={track(scene,exit?'ln-drain':'ln-open-field')}/>
    <div className="ln-closed-art" style={track(exit?'close.night:k.g':'close.day:k.g',exit?'ln-fold-day':'ln-grow-day')}>
      <KolamLine width={342} height={360} total={dots} done={dots} unit={dots<=13?62:undefined}
        label={results.total+' of '+results.total+' things done'}/>
      {animate&&!exit&&<div aria-hidden="true" className="ln-closed-shine" style={track('close.day:run','ln-shine')}>
        <KolamLine width={342} height={360} total={dots} done={dots} unit={dots<=13?62:undefined} label={false}/>
      </div>}
    </div>
    <section className="ln-closed-copy" style={track(exit?'close.night:big.o':'close.day:big.o',exit?'ln-closed-out':'ln-closed-in')}>
      <h1>{title}</h1>
      <p>{words.first+' '+words.second}</p>
      {tomorrow&&<p>{tomorrow}</p>}
    </section>
    {shareError&&<p role="alert">The picture didn’t open. Try again.</p>}
    <div className="ln-closed-end">
      <Button grow onClick={()=>setExit(true)}>Good night</Button>
      <IconButton icon="share" label="Share the picture of today" size={25} onClick={share}/>
    </div>
  </LinePage>;
}
