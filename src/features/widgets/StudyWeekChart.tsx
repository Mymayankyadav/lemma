import { useState, type SyntheticEvent } from 'react'
import { Chart } from '../../ui/v7/Chart'
import { duration, type StudyWeek } from '../../widgets/view/studyWeek'

export function StudyWeekChart({week,tableOnly=false}:{week:StudyWeek;tableOnly?:boolean}) {
  const [table,toggle]=useState(false)
  const [detail,show]=useState('')
  const choose=(event:SyntheticEvent)=>{
    const mark=event.target instanceof Element && event.target.closest('[data-chart-point]')
    if (mark) show(mark.getAttribute('aria-label')??'')
  }
  const asTable=table || tableOnly
  return <>
    {!tableOnly && <button type="button" onClick={()=>toggle(!table)}>{asTable?'Show chart':'View as table'}</button>}
    {asTable?<div className="widget-table-scroll">
      <table>
        <caption>{week.summary}</caption>
        <thead><tr><th scope="col">Day</th>
          {week.subjects.map(name=><th key={name} scope="col">{name}</th>)}<th scope="col">Total</th></tr></thead>
        <tbody>{week.columns.map(day=><tr key={day.label}><th scope="row">{day.label}</th>
          {day.values.map((n,i)=>{
            const text=day.label+' · '+week.subjects[i]+' '+duration(n)
            return <td key={week.subjects[i]}><button type="button" aria-label={text} onClick={()=>show(text)}>{duration(n)}</button></td>
          })}
          <td>{duration(day.values.reduce((sum,n)=>sum+n,0))}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">Total</th>{week.totals.map((n,i)=><td key={week.subjects[i]}>{duration(n)}</td>)}
          <td>{duration(week.total)}</td></tr></tfoot>
      </table>
    </div>:<div onClickCapture={choose} onFocusCapture={choose}>
      <Chart title="Study by subject" heading="h3" data={week.columns} kind="stacked" compact
        series={week.subjects.map(name=>({label:name}))} format={duration} summary={week.summary}/>
    </div>}
    <p role="status" aria-atomic="true">{detail}</p>
  </>
}
