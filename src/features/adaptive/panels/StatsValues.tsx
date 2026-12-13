import {formatDuration} from '../../../lib/format';

export type StatsFit={pAll:number;pCore:number;required:number;supply:number};
export type StatsPathFits=Record<string,{title:string;fit:StatsFit}>;

export function statsDate(day:string,weekday=true){
 return new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',...(weekday?{weekday:'short'} as const:{})}).format(new Date(day+'T00:00:00Z')).replace(',','');
}
export function StatsFitDetails({pAll,pCore,required,supply}:StatsFit){
 return <div className="v7-atlas-fit" data-risk={pAll<.8||undefined}>
  <strong>Plan fits {Math.round(pAll*100)}% · core {Math.round(pCore*100)}%</strong>
  <small>{formatDuration(required)} required · {formatDuration(supply)} available across the plan</small>
 </div>;
}
export function StatsPathDetails({fits,exclude=[]}:{fits?:StatsPathFits;exclude?:string[]}){
 return <>{Object.entries(fits??{}).filter(([id])=>!exclude.includes(id)).map(([id,{title,fit}])=><section key={id} aria-label={title+' schedule'}>
  <h3>{title}</h3><StatsFitDetails {...fit}/>
 </section>)}</>;
}
export function StatsCardBudget({quota,used,load30=[]}:{quota:number;used:number;load30?:number[]}){
 const max=Math.max(1,Math.ceil(Math.max(...load30)));
 return <div className="v7-learning-details">
  <strong>New cards {used}/{Math.floor(quota)} today</strong>
  <small>{quota.toFixed(1)} card units/day · rolling seven-day allowance</small>
  {load30.length>0&&<figure>
   <svg viewBox="0 0 260 120" width="100%" role="img" aria-label="Forecast card review time by day">
    <g fill="currentColor" fontSize="10">
     <text x="4" y="12">Review time</text><text x="4" y="28">{formatDuration(max)}</text><text x="4" y="91">0 min</text>
     <text x="62" y="105">Day 1</text><text x="252" y="105" textAnchor="end">Day {load30.length}</text>
    </g>
    <path d="M62 24V90H252" fill="none" stroke="currentColor" opacity=".5"/>
    <polyline fill="none" stroke="currentColor" points={load30.map((v,i)=>[62+i*190/Math.max(1,load30.length-1),90-v/max*66].join(',')).join(' ')}/>
   </svg>
   <figcaption>Estimated daily review time over the next {load30.length} days.</figcaption>
  </figure>}
 </div>;
}
