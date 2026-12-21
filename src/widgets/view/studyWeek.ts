import { LIMITS } from '../calculation/types'
import { label, validProjection, type Projection } from './layout'

export const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'] as const
export const duration=(minutes:number)=>{
  const hours=Math.floor(minutes/60),rest=minutes%60
  return [hours?hours+'h':'',rest||!hours?rest+'m':''].filter(Boolean).join(' ')
}
export type WeekColumn={label:string;values:number[]}
export type StudyWeek={
  summary:string; legend:string; total:number; recorded:number
  subjects:string[]; totals:number[]; columns:WeekColumn[]
}

/** A single authorized result series, in day-major order, supplies the text,
 * accessible table and chart. Never pad a missing observation with zero. */
export function studyWeek(data:Projection):StudyWeek|null {
  if (!validProjection(data) || data.series.length!==1 || data.series[0].unit!=='minutes' ||
      data.labels.length%7 || data.labels.length>LIMITS.rows) return null
  const size=data.labels.length/7
  const subjects=data.labels.slice(0,size)
  if (new Set(subjects).size!==size || !subjects.every(label)) return null
  const totals=subjects.map(()=>0)
  const columns:WeekColumn[]=[]
  let total=0,recorded=0
  for (let index=0;index<7;index++) {
    const values:number[]=[]
    for (const [subject,name] of subjects.entries()) {
      const cell=index*size+subject
      const value=data.series[0].values[cell]
      if (typeof value!=='number' || !Number.isSafeInteger(value) || value<0 ||
          data.labels[cell]!==name || !Number.isSafeInteger(total+value)) return null
      totals[subject]+=value
      total+=value
      values.push(value)
    }
    if (values.some(n=>n>0)) recorded++
    columns.push({label:weekdays[index],values})
  }
  const summary=total===0?'No study time recorded this week':duration(total)+' studied this week'
  const legend=subjects.map((name,i)=>name+' '+duration(totals[i])).join(' · ')
  return {summary,legend,total,recorded,subjects,totals,columns}
}
