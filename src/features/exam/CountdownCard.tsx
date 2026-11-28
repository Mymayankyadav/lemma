import {Link} from 'react-router'
import type {ExamHomeSitting} from '../../data/exam/contract'
import {marks,remainingTime} from './model'
import {tutorHref} from '../tutor/tutorHref'
import {ListRow} from '../../ui/v7/SurfaceContent';
import {MEANING_ICON} from '../../ui/v7/meanings'

export function CountdownCard({sitting,now,online,row=false}:{sitting:ExamHomeSitting;now:number;online:boolean;row?:boolean}){
 const ledger='/p/'+encodeURIComponent(sitting.slug)+'?tab=exam&examSitting='+encodeURIComponent(sitting.id)
 const prep=tutorHref(sitting.slug)+'?'+new URLSearchParams({exam:sitting.id,question:'Use the exam planner for sitting '+sitting.id+' and help me with its next task.'})
 const date=sitting.starts_at?new Intl.DateTimeFormat(undefined,{weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit',timeZone:sitting.time_zone}).format(new Date(sitting.starts_at)):null
 if(row)return <ListRow to={online?prep:ledger} title={sitting.title} meta={[online?'Prep now':'Ledger',date].filter(Boolean).join(' · ')}
  lead={<MEANING_ICON.targetDate width={20} height={20} aria-hidden="true"/>}/>
 return <section className="v7-exam-panel" aria-label="Upcoming exam">
  <h2 className="v7-subhead">{sitting.title}</h2>
  {date&&<p>{date} · {remainingTime(sitting.starts_at,now)}</p>}
  {sitting.coverage&&<p>{marks(sitting.coverage.secure)}{sitting.total_marks?'/'+marks(sitting.total_marks):''} marks independently covered</p>}
  <div className="v7-exam-actions">
   {online&&<Link className="v7-button v7-secondary" to={prep}><span>Prep now</span></Link>}
   <Link className="v7-button v7-secondary" to={ledger}><span>Ledger</span></Link>
  </div>
 </section>
}
