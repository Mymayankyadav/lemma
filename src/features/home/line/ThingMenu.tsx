import {useRef,useState} from 'react';
import {done} from '../../../app/line/doneCard';
import {getTaskApi} from '../../../data/tasks';
import type {TaskRecord} from '../../../data/tasks/contract';
import {isNative} from '../../../platform/native';
import {Button,OneField,Row,Rows,Sheet} from '../../../ui/line';
import {localClockInstant,localWallParts} from '../../time-log/local-time';
import {todayActionScope} from '../v7/todayNeedsYouActions';

type Menu='menu'|'split'|'add'|'delete'|'remind';
type Props={
  task:TaskRecord; zone:string; initial:'menu'|'split'; close:()=>void; edit:()=>void; fail:()=>void;
  part:(id:string)=>void; refresh:()=>void; back:()=>void; defer?:(tomorrow:boolean)=>void;
};

function wallValue(at:string,zone:string) {
  const {day,clock}=localWallParts(at,zone);
  return day+'T'+clock.slice(0,5);
}

export function ThingMenu({task,zone,initial,edit,fail,part,refresh,close,back,defer}:Props){
  const [view,show]=useState<Menu>(initial);
  const [wall,setWall]=useState(task.remindAt?wallValue(task.remindAt,zone):'');
  const [warning,warn]=useState('');
  const pending=useRef(false);
  const parts=task.parts??[];
  const available=isNative();
  const [day,time]=wall.split('T');
  const at=wall&&localClockInstant(day,time,zone,task.remindAt??undefined);
  const valid=at&&Date.parse(at)>Date.now()&&at!==task.remindAt;
  async function save(kind:'add'|'delete'|'cancel'|'remind'|'clear',title?:string){
    if(pending.current)return;
    const current=todayActionScope();
    const api=getTaskApi();
    pending.current=true;
    try{
      let undo:()=>Promise<unknown>;
      const {id,version}=task;
      if(kind==='delete'){
        if(!api.restoreDeletedTask)throw Error('Restore is unavailable.');
        const {actionNo}=await api.deleteTask(id,version);
        undo=()=>api.restoreDeletedTask!(task,actionNo);
      }else if(kind==='cancel'){
        const {record}=await api.updateTask(id,version,{status:'cancelled'});
        undo=()=>api.updateTask(id,record.version,{status:task.status});
      }else{
        if(!api.updateTaskExtra)throw Error('Details are unavailable.');
        if(kind==='remind'){
          if(!valid||!at||Date.parse(at)<=Date.now())return;
          if(isNative()){
            const {requestNotificationPermission}=await import('../../../platform/permissions');
            if(!current())return;
            const permission=await requestNotificationPermission();
            if(!current())return;
            if(permission!=='granted'){warn('This device can’t remind you');return;}
          }
        }
        const add=kind==='add';
        const patch=add?{parts:[...parts,{id:crypto.randomUUID(),title:title!,done:false}]}:
          {remindAt:kind==='clear'?null:at||null};
        const {record}=await api.updateTaskExtra(id,version,patch);
        undo=()=>api.updateTaskExtra!(id,record.version,add?{parts}:{remindAt:task.remindAt??null});
      }
      if(!current())return;
      close();refresh();
      if(kind==='cancel'||kind==='delete')back();
      const messages={cancel:'Task cancelled',delete:'Task deleted',add:'Part added',remind:'Reminder set',clear:'Reminder removed'};
      done({title:messages[kind],onUndo:()=>{
        if(current())void undo().then(()=>{if(current())refresh();},()=>{if(current())fail();});
      }});
    }catch{if(current())fail();}
    finally{pending.current=false;}
  }
  if(view==='add')return <OneField title="Add a part" hint="Name the part" value="" max={200}
    onSave={name=>void save('add',name)} onClose={close}/>;
  if(view==='split')return <Sheet title="Parts" open onClose={close}>
    <Rows>{parts.map(p=><Row key={p.id} title={p.title} end={p.done?'Done':'Open'}
      onClick={()=>{part(p.id);close();}}/>)}</Rows>
    <Button grow onClick={()=>show('add')} disabled={parts.length>=50}>Add a part</Button>
  </Sheet>;
  if(view==='delete')return <Sheet title="Delete this task?" open onClose={close}>
    <p>{task.title}</p>
    <Button grow onClick={()=>void save('delete')}>Delete</Button>
    <Button grow kind="outline" onClick={close}>Keep it</Button>
  </Sheet>;
  if(view==='remind')return <Sheet title="Remind me" open onClose={close}
    dirty={wall!==(task.remindAt?wallValue(task.remindAt,zone):'')}>
    {available&&<><input className="ln-one-input" aria-label="Remind me" type="datetime-local" value={wall}
      onChange={event=>setWall(event.currentTarget.value)}/>
      <p className="ln-sub">{warning||zone}</p>
      <Button grow disabled={!valid} onClick={()=>void save('remind')}>Save</Button></>}
    {task.remindAt&&<Button grow kind="outline" onClick={()=>void save('clear')}>Remove reminder</Button>}
  </Sheet>;
  return <Sheet open title={task.title} onClose={close}>
    <Rows>
      <Row title="Move" onClick={edit}/>
      {defer&&<><Row title="Tomorrow" onClick={()=>{defer(true);close();}}/>
        <Row title="Not today" onClick={()=>{defer(false);close();back();}}/></>}
      <Row title="Split into parts" onClick={()=>show('split')}/>
      <Row title="Remind me" sub={!available?'This device can’t remind you':task.remindAt?wallValue(task.remindAt,zone).replace('T',' '):undefined}
        {...(available||task.remindAt?{onClick:()=>show('remind')}:{})}/>
      {!task.completedAt&&task.status!=='cancelled'&&<Row title="Cancel task" onClick={()=>void save('cancel')}/>}
      <Row title="Delete task" onClick={()=>show('delete')}/>
    </Rows>
  </Sheet>;
}
