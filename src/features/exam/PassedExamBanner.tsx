import {useId,useState,type FormEvent} from 'react'
import {Button} from '../../ui/v7/Controls';
import {Sheet} from '../../ui/v7/Sheet';
import {Disclosure} from '../../ui/v7/Disclosure'
import type {SittingChange,SittingRecord} from '../../data/exam/contract'
import {zoneLongName} from '../../lib/format'
import {instantInZone,zonedInput} from '../calendar/block-sheet/blockTime'
import {ExamDateTimeFields} from './ExamDateTimeFields'

const SIX_HOURS=6*3600000
function deferKey(owner:string,sitting:SittingRecord){
 return 'lemma.exam-not-yet:'+owner+':'+sitting.id+':'+sitting.starts_at
}
export function deferExamQuestion(owner:string,sitting:SittingRecord,now=Date.now()){
 const until=now+SIX_HOURS
 try{localStorage.setItem(deferKey(owner,sitting),String(until))}catch{/* This view still respects the dismissal. */}
 return until
}
function readUntil(key:string){
 try{return Number(localStorage.getItem(key))||0}catch{return 0}
}

export function PassedExamBanner({sitting,owner,now,disabled,onChange,row=false}:{
 sitting:SittingRecord;owner:string;now:number;disabled:boolean;onChange:(change:SittingChange)=>Promise<void>;row?:boolean
}){
 const formId=useId()
 const key=deferKey(owner,sitting)
 const [until,setUntil]=useState(()=>readUntil(key)),[postpone,setPostpone]=useState(false)
 const [newDate,setNewDate]=useState('')
 const [error,setError]=useState(''),[busy,setBusy]=useState(false)
 if(!sitting.starts_at||Date.parse(sitting.starts_at)>now||now<until||sitting.status==='finished'||sitting.status==='cancelled')return null
 const start=instantInZone(newDate,sitting.time_zone)
 const zoneLabel=zoneLongName(sitting.time_zone,start?new Date(start):undefined)
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(!start||Date.parse(start)<=Date.now()){
   setError('Choose a future date and time in '+zoneLabel+'.')
   return
  }
  if(await apply({operation:'update',patch:{starts_at:start,time_zone:sitting.time_zone}}))setPostpone(false)
 }
 async function apply(change:SittingChange){
  if(disabled||busy)return false
  try{setBusy(true);setError('');await onChange(change);return true}
  catch(reason){setError(reason instanceof Error?reason.message:'Could not update the exam.');return false}
  finally{setBusy(false)}
 }
 function dismiss(){
  if(disabled||busy)return
  setUntil(deferExamQuestion(owner,sitting))
 }
 const question='Did '+sitting.title+' take place?'
 const actions=<>
  <div className="v7-exam-actions">
   <Button disabled={disabled||busy} onClick={()=>{void apply({operation:'finish',patch:{happened:true}})}}>Yes</Button>
   <Button disabled={disabled||busy} onClick={()=>{setError('');setNewDate('');setPostpone(true)}}>Postponed</Button>
   <Button disabled={disabled||busy} onClick={dismiss}>Not yet</Button>
  </div>
  {error&&!postpone&&<p role="alert">{error}</p>}
  {postpone&&<Sheet open title="New exam date" onClose={()=>{if(!busy)setPostpone(false)}}
   footer={<Button form={formId} type="submit" variant="primary" disabled={busy||disabled}>Save new date</Button>}>
   <form id={formId} className="v7-exam-form" onSubmit={event=>{void submit(event)}}>
    <ExamDateTimeFields dateLabel="New exam date" timeLabel="Start time" today={zonedInput(new Date(now).toISOString(),sitting.time_zone).slice(0,10)}
     value={newDate} onChange={setNewDate}/>
    <p className="v7-meta">{zoneLabel}</p>
    {error&&<p role="alert">{error}</p>}
   </form>
  </Sheet>}
 </>
 if(row)return <Disclosure label={question} animate>{actions}</Disclosure>
 return <section className="v7-exam-panel v7-exam-callout" aria-label="Exam date passed">
  <h2 className="v7-subhead">{question}</h2>{actions}
 </section>
}
