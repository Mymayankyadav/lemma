import {isFlagOn} from '../../../flags';
import type {ProjectSummary} from '../../../data/types';
import {formatDuration,formatTimeLeft} from '../../../lib/format';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import {subjectClass} from '../../../ui/v7/Subject';
import {kitSubject} from '../../atlas/v7/model';
import type {DueItem} from '../deadlines/DueDayItems';

const origin=(kind:string)=>kind==='owner'?'Deadline':kind==='project_target'?'Path target date':'Checkpoint due';
/** CA2: deadlines and practice share the block row's design — time column, icon, subject rule, title in Body.
 *  B2: the time column says how long is left from the full due date and time, never the effort still left. */
export function DueRow({item,zone,projects=[],now}:{item:DueItem;zone:string;projects?:readonly ProjectSummary[];now?:Date}){
 const options={zone,now:now??new Date(),clock24h:true};
 if(item.type==='deadline'){
  const row=item.value,project=row.projectId?projects.find(candidate=>candidate.id===row.projectId):undefined;
  const subject=project?kitSubject(project.subject.name):null;
  return <li className={'v7-ag-row'+(subject?' '+subjectClass(subject):'')} data-kind="due">
   <span className="v7-ag-time">{formatTimeLeft(row.due,options)}</span>
   <span className="v7-ag-body"><strong><MEANING_ICON.deadline aria-hidden="true" className="v7-ag-icon"/>{row.title}</strong>
    <small>{row.kind==='exam'&&isFlagOn('examMode')?'Exam':origin(row.origin)}{project?' · '+project.title:''}{row.remainingMinutes!==null?' · about '+formatDuration(row.remainingMinutes)+' of work':''}</small></span>
  </li>;
 }
 const row=item.value;
 return <li className="v7-ag-row" data-kind="due">
  <span className="v7-ag-time">{formatTimeLeft({kind:'date',date:row.nextDueDate!},options)}</span>
  <span className="v7-ag-body"><strong><MEANING_ICON.practice aria-hidden="true" className="v7-ag-icon"/>{row.title}</strong><small>Practice due</small></span>
 </li>;
}
