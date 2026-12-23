import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {useNavigate,useSearchParams} from 'react-router';
import {LinePage} from '../../../app/line/Page';
import {getDayPlanApi} from '../../../data/day-plans';
import {civilPlanDate} from '../../../data/day-plans/model';
import {useHome,useSettings} from '../../../data/hooks';
import {isFlagOn} from '../../../flags';
import {ownerZone} from '../../../lib/format';
import {screenReaderStatus} from '../../../platform/screenReader';
import {Button,OneField,Row,Rows,Sheet} from '../../../ui/line';
import {haptic} from '../../../ui/v7/haptics';
import {recentSession,subscribeRecentSession} from '../../../ui/v7/recentScope';
import {playSound,soundsOn} from '../../../ui/v7/sounds';
import {useMoneyLocked} from '../../money/appLock';
import {canCloseOwnerDay,ownerCivilDate} from '../../ritual/model';
import {closeDayRecord} from '../../ritual/v7/closeModel';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import {Closed} from './Closed';
import {CloseView,aimQuestion} from './CloseView';
import {readClosing,settlement} from './closeFacts';
import {settleInOrder,tomorrowWords} from './closeLines';

type Data=Awaited<ReturnType<typeof readClosing>>;
type Ready={date:string;data:Data;sound:boolean;back:()=>void};

function Finished({data,date,back,animate}:{data:Data;date:string;back:()=>void;animate:boolean}){
  const [reader,report]=useState<boolean>();
  const [error,failed]=useState(false);
  useEffect(()=>{
    let active=true;
    void screenReaderStatus().then(value=>{if(active)report(value);});
    return ()=>{active=false;};
  },[]);
  const share=async()=>{
    const current=todayActionScope();
    failed(false);
    try{
      const {shareCard}=await import('../../../ui/v7/shareImage');
      if(current())await shareCard({kind:'day',closed:{date,...data.results}});
    }catch{if(current())failed(true);}
  };
  return <Closed date={date} results={data.results} reader={reader} animate={animate}
    tomorrow={tomorrowWords(data.first,data.zone)} leave={back} share={()=>void share()} shareError={error}/>;
}

function OpenDay({date,data,sound,back}:Ready){
  const {zone}=data;
  const client=useQueryClient();
  const plan=useRef(data.plan);
  const ritual=data.plan?.ritual;
  const [aim,setAim]=useState(typeof ritual?.tomorrowAim==='string'?ritual.tomorrowAim:'');
  const [first,pick]=useState(typeof ritual?.tomorrowFirstTaskId==='string'?
    ritual.tomorrowFirstTaskId:data.plan?.tomorrowFirstTaskId??'');
  const [rows,setRows]=useState(data.rows);
  const [sheet,open]=useState<'first'|'aim'>();
  const [error,failed]=useState('');
  const [busy,wait]=useState(false);
  const [closed,finish]=useState(false);
  const lock=useRef(false);
  const save=useMemo(()=>settlement(date,zone),[date,zone]);
  const cancelled=useRef(new Set<string>());
  const dropped=rows.filter(row=>row.end.kind==='task'&&row.choice==='drop').map(row=>row.end.id);
  const available=data.tasks.filter(task=>!dropped.includes(task.id)&&!cancelled.current.has(task.id));
  const chosen=available.find(task=>task.id===first);
  const tomorrow=chosen?{title:chosen.title,minutes:chosen.estimateMinutes??undefined}:data.first;
  const closeSheet=()=>open(undefined);
  const submit=async()=>{
    if(lock.current||closed||!canCloseOwnerDay(date,new Date(),zone))return;
    lock.current=true;wait(true);failed('');
    const current=todayActionScope();
    try{
      const result=await settleInOrder(rows,save);
      if(!current())return;
      for(const row of rows.slice(0,rows.length-result.remaining.length)){
        if(row.end.kind==='task'&&row.choice==='drop')cancelled.current.add(row.end.id);
      }
      setRows(result.remaining);
      if(result.failed){failed(result.failed.key);return;}
      plan.current=await closeDayRecord(getDayPlanApi(),{plan:plan.current,date,zone,aim,
        first:chosen?.id??'',taskIds:available.map(task=>task.id)},next=>{
        if(!current())throw Error('Open the day again.');
        plan.current=next;
      });
      if(!current())return;
      finish(true);
      void haptic('complete');
      void playSound('chime',sound);
      for(const key of ['home','tasks','day-plans','study','parked-thoughts']){
        void client.invalidateQueries({queryKey:[key]});
      }
    }catch{if(current())failed('close');}
    finally{lock.current=false;if(current())wait(false);}
  };
  if(closed||data.plan?.status==='closed'){
    return <Finished data={{...data,first:tomorrow}} date={date} back={back} animate={closed}/>;
  }
  return <>
    <CloseView facts={{date,zone,rows,tomorrow,aim,error,busy}} actions={{
      back,change:()=>open('first'),edit:()=>open('aim'),finish:()=>void submit(),
      choose:(row,choice)=>setRows(old=>old.map(item=>item.key===row.key?{...item,choice}:item)),
    }}/>
    {sheet==='first'&&<Sheet title="First task tomorrow" open onClose={closeSheet}>
      <Rows>
        <Row title="Not chosen yet" onClick={()=>{pick('');closeSheet();}}/>
        {available.map(task=><Row key={task.id} title={task.title} onClick={()=>{pick(task.id);closeSheet();}}/>)}
      </Rows>
    </Sheet>}
    {sheet==='aim'&&<OneField title={aimQuestion} value={aim} hint="Say it in your own words"
      max={200} allowEmpty note="This may be empty." onClose={closeSheet}
      onSave={text=>{setAim(text);closeSheet();}}/>}
  </>;
}

export default function Close(){
  const [params]=useSearchParams();
  const go=useNavigate();
  const owner=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession);
  const settings=useSettings(),home=useHome(),locked=useMoneyLocked();
  const money=isFlagOn('money')&&!locked&&!!home.data&&!home.data.money?.hidden;
  const zone=ownerZone(settings.data);
  const given=params.get('date');
  let date='';
  try{date=given===null?ownerCivilDate(new Date(),zone):civilPlanDate(given);}
  catch{/* The requested date is invalid. Do not replace it with the current day. */}
  const query=useQuery({
    queryKey:['line-close',owner,date,zone,money],queryFn:()=>readClosing(date,zone,money),
    enabled:!!date&&!!settings.data,staleTime:Infinity,gcTime:0,meta:{persist:false},retry:false,
  });
  const back=()=>go('/',{replace:true,state:{lineBack:true}});
  const data=query.data;
  if(data&&canCloseOwnerDay(date,new Date(),data.zone)){
    if(data.plan?.status==='draft'&&data.plan.ritual.v7RitualOnly!==true){
      return <LinePage label="Close the day" scene="night">
        <p>Confirm the day plan before closing.</p>
        <Button to={'/calendar?view=day&date='+date}>Open the plan</Button>
        <Button kind="quiet" onClick={back}>Back to Today</Button>
      </LinePage>;
    }
    return <OpenDay key={owner+date+data.zone} data={data} date={date} sound={soundsOn(settings.data?.ui)} back={back}/>;
  }
  const error=query.isError||settings.isError;
  return <LinePage label="Close the day" scene="night">
    <p role="status">{!date?'That date isn’t valid.':data?'You can close a day once it has started.':
      error?'The day didn’t open.':'Opening the day…'}</p>
    {error&&<Button onClick={()=>void (settings.isError?settings.refetch():query.refetch())}>Try again</Button>}
    <Button kind="quiet" onClick={back}>Back to Today</Button>
  </LinePage>;
}
