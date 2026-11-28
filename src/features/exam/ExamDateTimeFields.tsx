import {DatePicker} from '../../ui/v7/DatePicker'
import {TimeField} from '../../ui/v7/TimeField'

export function ExamDateTimeFields({value,onChange,dateLabel,timeLabel,today}:{
 value:string;onChange:(wall:string)=>void;dateLabel:string;timeLabel:string;today:string
}){
 const [date,time='']=value.split('T')
 return <div className="v7-exam-form-pair v7-exam-date-time">
  <DatePicker label={dateLabel} today={today} value={date} onChange={day=>onChange(day+'T'+time)}/>
  <TimeField label={timeLabel} value={time} onChange={clock=>onChange(date+'T'+clock)}/>
 </div>
}
