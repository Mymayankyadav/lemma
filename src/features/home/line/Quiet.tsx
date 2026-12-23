import {useCallback,useEffect,useRef,useState} from 'react';
import {useNavigate} from 'react-router';
import {LinePage} from '../../../app/line/Page';
import {Icon,IconButton} from '../../../ui/line';
import {haptic} from '../../../ui/v7/haptics';
import {useWakeLock} from '../../focus/v7/deskClock';
import './quiet.css';

const choices=[
  {name:'At the desk',title:'Follow the line around once.',
    text:'Then listen to the room for a moment. Nothing is counted or kept.'},
  {name:'Between tasks',title:'Let the last thing go.',
    text:'Follow the line once, then feel both feet on the floor. Nothing is counted or kept.'},
  {name:'One thing',title:'Look at one thing near you.',
    text:'Follow its edge with your eyes, slowly. Nothing is counted or kept.'},
];
const minute=60000;

type Props={close:()=>void;choice:number;restart:number;choose:(next:number)=>void;over:boolean;progress?:number};
export function QuietView({close,choice,restart,choose,over,progress}:Props){
  const words=choices[choice];
  const ring=over?1:progress;
  return <LinePage label="A quiet minute" scene="night" bar={false} places={false} className="ln-quiet">
    <IconButton icon="close" size={26} label="Close" onClick={close}/>
    <div className="ln-quiet-ring">
      <svg width="280" height="280" viewBox="0 0 280 280" role="img"
        aria-label={over?'A line around one dot':'A line around a dot. Breathe with it'}>
        <circle cx="140" cy="140" r="108" fill="none" stroke="var(--ln-ring-quiet)" strokeWidth={8}/>
        <circle key={restart} cx="140" cy="140" r="108" fill="none" stroke="var(--ln-gold)"
          strokeLinecap="round" strokeWidth={8} transform="rotate(-90 140 140)" pathLength={1} strokeDasharray="1"
          strokeDashoffset={1-(ring??1)} className={ring===undefined?'ln-minute':undefined}
          style={ring===undefined?{animationDuration:minute+'ms'}:undefined}/>
        <circle cx="140" cy="140" r="16" fill="var(--ln-white)"/>
      </svg>
    </div>
    <h1 aria-live="polite">{over?'That was a minute.':words.title}</h1>
    {!over&&<>
      <p>{words.text}</p>
      <div role="group" aria-label="Choose a pause" className="ln-quiet-choices">
        {choices.map(({name},index)=><button type="button" key={name} aria-pressed={choice===index}
          onClick={()=>choose(index)}>{choice===index&&<Icon name="check" size={18}/>}{name}</button>)}
      </div>
    </>}
  </LinePage>;
}

/** The clock and selection live only in this mounted page. */
export function QuietMinute({close}:{close:()=>void}){
  const [choice,pick]=useState(0);
  const [turn,again]=useState(0);
  const [over,finish]=useState(false);
  const leave=useRef(close);
  leave.current=close;
  useWakeLock(!over);
  useEffect(()=>{
    const timer=setTimeout(()=>{
      if(over){leave.current();return;}
      finish(true);haptic('check');
    },over?4000:minute);
    return ()=>clearTimeout(timer);
  },[over,turn]);
  return <QuietView choice={choice} restart={turn} over={over} close={close}
    choose={index=>{pick(index);again(value=>value+1);}}/>;
}

export default function Quiet(){
  const go=useNavigate();
  const back=useCallback(()=>window.history.state?.idx>0?go(-1):go('/',{replace:true,state:{lineBack:true}}),[go]);
  return <QuietMinute close={back}/>;
}
