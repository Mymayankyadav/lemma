import {useState,useSyncExternalStore} from 'react';
import {useQuery} from '@tanstack/react-query';
import {useNavigate} from 'react-router';
import {LinePage} from '../../../app/line/Page';
import {useHome,useInsightData,useSettings} from '../../../data/hooks';
import {ownerZone} from '../../../lib/format';
import {Button,IconButton} from '../../../ui/line';
import {partMotion} from '../../../ui/line/motion';
import {weekLine} from '../../../ui/line/weekLine';
import {recentSession,subscribeRecentSession} from '../../../ui/v7/recentScope';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import {weekday} from './dayRows';
import {readWeek,type WeekFacts} from './weekFacts';
import {weekFigures,weekRange} from './weekWords';
import './week.css';

type Props={facts:WeekFacts;back:()=>void;share:()=>void;error?:boolean};
export function WeekView({facts,back,share,error}:Props){
  const {days,dates,lines,exam}=facts;
  const {title,label,figures}=weekFigures(facts);
  const range=weekRange(dates[0],dates[6]);
  return <LinePage label="Your week" bar={false} places={false} className="ln-week">
    <header><IconButton icon="close" size={26} label="Close" onClick={back}/>
      <span>{range}</span><IconButton icon="share" size={24} label="Share this page" onClick={share}/>
    </header>
    <svg role="img" aria-label={label} width="350" height="96" viewBox="0 0 350 96">
      {weekLine(days).map(path=><path key={path} d={path} fill="none" stroke="currentColor"
        strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" pathLength={1}
        style={{animation:partMotion('day.done','ln-close-day')}}/>)}
      {days.map((active,i)=><circle key={dates[i]} cx={28+i*49} cy={48} r={4.5}
        fill={active?'var(--ln-marigold)':'var(--ln-sea-rest)'}/>)}
    </svg>
    <div className="ln-week-letters" aria-hidden="true">
      {dates.map(day=><span key={day}>{weekday(day)[0]}</span>)}
    </div>
    <h1 style={{animation:partMotion('place','ln-week-in')}}>{title}</h1>
    <div className="ln-week-figures">
      {figures.map(row=><div key={row.label}><strong>{row.figure}</strong><span>{row.label}</span></div>)}
    </div>
    {lines&&<p>{lines}</p>}
    {error&&<p role="alert">The picture didn’t open. Try again.</p>}
    <footer>
      {exam&&<p>{exam}</p>}
      <Button grow to="/calendar?plan=1">Plan next week</Button>
    </footer>
  </LinePage>;
}

export default function WeekPage(){
  const go=useNavigate();
  const owner=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession);
  const settings=useSettings(),home=useHome(),insight=useInsightData(7);
  const [now]=useState(()=>Date.now());
  const [error,fail]=useState(false);
  const zone=ownerZone(settings.data);
  const rollover=settings.data?.rolloverHour??4;
  const query=useQuery({
    queryKey:['line-week',owner,zone,now,rollover,home.dataUpdatedAt,insight.dataUpdatedAt],
    queryFn:()=>readWeek(now,zone,rollover,home.data,insight.data),
    enabled:!!settings.data&&!home.isPending&&!insight.isPending,gcTime:0,meta:{persist:false},
  });
  const back=()=>window.history.state?.idx>0?go(-1):go('/',{replace:true,state:{lineBack:true}});
  const facts=query.data;
  if(!facts){
    const failed=settings.isError||query.isError;
    return <LinePage label="Your week" bar={false} places={false} className="ln-week">
      <header><IconButton icon="close" label="Close" onClick={back}/></header>
      <p role="status">{failed?'Your week didn’t open.':'Opening your week…'}</p>
      {failed&&<Button onClick={()=>void (settings.isError?settings.refetch():query.refetch())}>Try again</Button>}
    </LinePage>;
  }
  const share=async()=>{
    const current=todayActionScope();
    fail(false);
    try{
      const {shareCard}=await import('../../../ui/v7/shareImage');
      const {days,minutes,reviews,proofs}=facts;
      if(current())await shareCard({kind:'week',counts:{days,minutes,reviews,proofs}});
    }catch{if(current())fail(true);}
  };
  return <WeekView facts={facts} back={back} share={()=>void share()} error={error}/>;
}
