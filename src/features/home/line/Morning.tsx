import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useNavigate} from 'react-router';
import {registerMorningPrompt} from '../../../app/line/barText';
import {narrativePrompt} from '../../life/brief/rules';
import {isFlagOn} from '../../../flags';
import {isNative} from '../../../platform/native';
import {writeDevicePref} from '../../../platform/device';
import {deviceVoice,type DeviceVoice} from '../../../platform/speak';
import {Button,Sheet,Switch} from '../../../ui/line';
import {dateOf} from '../../../ui/line/words';
import {useLifeBrief} from '../../life/brief/read';
import {shiftDay} from '../../calendar/model';
import {shouldAsk} from './aims';
import {markMorning,morningLines,morningPref,validMorningTime,type MorningPref} from './morningLines';
import {MorningView} from './MorningView';
import {refreshReminders} from './restDay';
import {useDayFacts} from './useDayFacts';

function TimeSheet({pref,save,close}:{pref:MorningPref;save:(value:MorningPref)=>void;close:()=>void}){
  const [at,time]=useState(pref.at),[ring,remind]=useState(pref.ring);
  const [message,warn]=useState('');
  const changed=at!==pref.at||ring!==pref.ring;
  async function apply(){
    if(ring&&!pref.ring&&isNative()){
      const {requestNotificationPermission}=await import('../../../platform/permissions');
      if(await requestNotificationPermission()!=='granted'){warn('This device can’t remind you');return;}
    }
    save({...pref,at,ring});
  }
  return <Sheet open title="Morning" onClose={close} dirty={changed}>
    <input aria-label="Comes at" type="time" max="11:59" value={at} className="ln-one-input" onChange={e=>time(e.target.value)}/>
    {isNative()&&<div className="ln-morning-time"><span>Remind me then</span>
      <Switch checked={ring} onChange={remind} label="Remind me then"/></div>}
    {message&&<p role="alert">{message}</p>}
    <Button grow onClick={()=>void apply()} disabled={!changed||!validMorningTime(at)}>Save</Button>
  </Sheet>;
}

function useReading(text:string){
  const [voice,setVoice]=useState<DeviceVoice|null>(null);
  const [reading,setReading]=useState(false);
  const active=useRef(0);
  useEffect(()=>{
    let live=true;
    const update=()=>{void deviceVoice().then(value=>{if(live)setVoice(value);});};
    update();
    if(!isNative())window.speechSynthesis?.addEventListener('voiceschanged',update);
    return ()=>{live=false;window.speechSynthesis?.removeEventListener('voiceschanged',update);};
  },[]);
  useEffect(()=>{
    const stop=()=>{active.current++;voice?.stop();setReading(false);};
    const hidden=()=>{if(document.hidden)stop();};
    setReading(false);
    document.addEventListener('visibilitychange',hidden);
    return ()=>{document.removeEventListener('visibilitychange',hidden);active.current++;voice?.stop();};
  },[voice,text]);
  function read(){
    if(!voice)return;
    const operation=++active.current;
    if(reading){voice.stop();setReading(false);return;}
    setReading(true);
    void voice.read(text).catch(()=>{if(operation===active.current)setVoice(null);})
      .finally(()=>{if(operation===active.current)setReading(false);});
  }
  return {reading,read:voice?read:undefined};
}

export default function Morning(){
  const go=useNavigate();
  const {facts,morning,blank,plan}=useDayFacts();
  const enabled=isFlagOn('lifeBriefing');
  const {brief,failed}=useLifeBrief('morning',false,enabled);
  const [pref,save]=useState(morningPref);
  const [short]=useState(pref.short);
  const [editing,show]=useState(false);
  const day=dateOf(facts.now,facts.zone);
  const today=enabled&&brief?.today===day?brief:null;
  useLayoutEffect(()=>{
    if(today)return registerMorningPrompt(()=>narrativePrompt(today));
  },[today]);
  const sleep=today?.sleepThrough===shiftDay(day,-1)?today.averageSleep:null;
  const view=morningLines(facts,{...morning,sleep,usual:today?.usualSleep,short});
  const spoken=[view.title,...view.lines.flatMap(line=>[line.title,line.note])].filter(Boolean).join('. ');
  const voice=useReading(spoken);
  const pending=blank||facts.loading||facts.waiting||(enabled&&!brief&&!failed);
  useEffect(()=>{
    if(pending)return;
    markMorning(day);
    if(!view.lines.length)void go('/',{replace:true,state:{lineBack:true}});
  },[pending,day,go,view.lines.length]);
  function update(value:MorningPref){
    save(value);writeDevicePref('morningLines',value);
    refreshReminders();show(false);
  }
  if(pending&&!view.lines.length)return <div role="status">Opening…</div>;
  if(!view.lines.length)return null;
  return <>
    <MorningView brief={view} pref={pref} actions={{go,...voice,adjust:()=>show(true),
      switchOn:on=>update({...pref,on}),close:()=>go(plan!==undefined&&shouldAsk(facts)?'/?view=aim':'/',{replace:true,state:{lineBack:true}})}}/>
    {editing&&<TimeSheet pref={pref} save={update} close={()=>show(false)}/>}
  </>;
}
