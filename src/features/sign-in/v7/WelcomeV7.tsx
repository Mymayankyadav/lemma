import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {useState} from 'react';
import {useNavigate} from 'react-router';
import {Copy} from 'lucide-react';
import {useSettings,useUpdateSettings} from '../../../data/hooks';
import {getMode} from '../../../data/mode';
import {Button,Field,Stepper,Switch} from '../../../ui/v7/components';
import {AppBar} from '../../../ui/v8';
import {v12On} from '../../../ui/v12/flag';
import {TimeField} from '../../../ui/v7/TimeField';
import {ConnectorAddress} from '../../settings/ConnectorAddress';
import {useNewPath} from '../../new-project/useNewPath';
import {useToast} from '../../../ui/Toast';
import {formatDuration} from '../../../lib/format';
import './welcome.css';
import {isFlagOn} from '../../../flags';
import RoomWelcome from './RoomWelcome';
import {SCENE_FOR, V12Art} from '../../../ui/v12/Artwork';
import {Lockup} from '../../../ui/v12/Mark';

const steps=['Connect your tutor','Start your first path','Your day'] as const;

/** PLAN §6.15 First run: three steps, each skippable, never blocking; it ends on Today. */
export default function WelcomeV7(){
 return isFlagOn('v7Room')?<RoomWelcome/>:<LegacyWelcome/>;
}
function LegacyWelcome(){
 const uiBeta=useSurfaceBeta();
 const navigate=useNavigate(),settings=useSettings(),update=useUpdateSettings(),notify=useToast(),path=useNewPath();
 const [step,setStep]=useState(0),[hours,setHours]=useState(2),[dayEnd,setDayEnd]=useState('17:00'),[remind,setRemind]=useState(true),[busy,setBusy]=useState(false);
 const data=settings.data;
 const foundations=uiBeta,v8=isFlagOn('v8Look');
 async function finish(extra:Record<string,unknown>={}){
  setBusy(true);
  try{if(data&&getMode()!=='demo')await update.mutateAsync({ui:{...(data.ui??{}),welcomed:true},...extra});}
  catch{notify('Could not save; you can change this in Settings.',{tone:'danger'});}
  finally{setBusy(false);navigate('/',{replace:true});}
 }
 const next=()=>step<2?setStep(step+1):void finish();
 async function createPath(){
  const result=await path.submit();
  if(result.kind==='created'||result.kind==='partial'){notify('Path created',{tone:'success'});setStep(2);}
  else if(result.kind==='failed')notify('Could not create the path.',{tone:'danger'});
 }
 async function saveDay(){
  const planning=data?.planning?{...data.planning,daily_minimum_minutes:hours*60,window_end:dayEnd}:undefined;
  await finish({...(planning?{planning}:{}),notify:{...(data?.notify??{}),enabled:remind}});
 }
 return <main id="main-content" className="v7-welcome" aria-label="Welcome">
  {/* V12: every welcome step is a focus screen: centred title and step line, no navigation. */}
  {v8&&(step===1||v12On())?<AppBar tier={v12On()?'focus':undefined} onClose={v12On()?()=>{navigate('/');}:undefined} title={steps[step]} eyebrow={`${v12On()?'Welcome · ':''}Step ${step+1} of ${steps.length}`}/>:
  <header className="v7-welcome-head">
   <p className="v7-eyebrow">{'Step '+(step+1)+' of 3'}</p>
   <ol className="v7-welcome-dots" aria-hidden="true">{steps.map((_,index)=><li key={index} data-done={index<=step||undefined}/>)}</ol>
   <h1 className={foundations?'v7-welcome-title':'v7-learn-title'}>{steps[step]}</h1>
  </header>}
  {v12On()&&step===0&&<Lockup size={48} className="v12-welcome-lockup"/>}
  {v12On()&&step===0&&<V12Art scene={SCENE_FOR.welcome} size="hero"/>}
  {step===0&&<section className="v7-welcome-body" aria-label={steps[0]}>
   <p>Lemma works with your AI tutor. Add this address as a connector in Claude or ChatGPT, then ask your tutor to read your study record.</p>
   {data?<ConnectorAddress value={data.connectorUrl}/>:<p className="v7-meta">The address appears once your settings load.</p>}
   <Button disabled={!data} onClick={()=>{void navigator.clipboard?.writeText(data?.connectorUrl??'').then(()=>notify('Copied',{tone:'success'})).catch(()=>notify('Could not copy',{tone:'danger'}));}}><Copy aria-hidden="true"/>Copy address</Button>
   <ol className="v7-welcome-list"><li>Open your tutor's settings and add a custom connector.</li><li>Paste the address and save.</li><li>Start a chat and say "Let's plan a new path".</li></ol>
  </section>}
  {step===1&&<section className="v7-welcome-body" aria-label={steps[1]}>
   <Field label="Name" placeholder="e.g. Abstract Algebra" value={path.name} onChange={event=>path.setName(event.target.value)} disabled={path.saving}/>
   <p className="v7-meta">Your tutor fills in the subject, goal and plan. You can add sources from the path later.</p>
   <Button variant="primary" loading={path.saving} disabled={!path.name.trim()} onClick={()=>{void createPath();}}>Create path</Button>
   {!v8&&<a className="v7-button v7-ghost" href="?demo=1#/"><span>Use the example</span></a>}
  </section>}
  {step===2&&<section className="v7-welcome-body" aria-label={steps[2]}>
   <Stepper label="Daily minimum" unit="h" format={n=>n===0?'None':formatDuration(n*60)} value={hours} min={0} max={12} onChange={setHours}/>
   <TimeField label="Day ends at" value={dayEnd} onChange={setDayEnd}/>
   <Switch label="Reminders" checked={remind} onChange={setRemind}/>
   <Button variant="primary" loading={busy} onClick={()=>{void saveDay();}}>Finish</Button>
  </section>}
  <div className="v7-welcome-foot" data-v12-foot={v12On()||undefined}><Button variant="ghost" disabled={busy} onClick={next}>{step<2?'Skip this step':'Skip and finish'}</Button>
   {step===0&&<Button variant={foundations?'primary':'secondary'} onClick={next}>Next</Button>}</div>
 </main>;
}
