import {useQuery} from '@tanstack/react-query';
import {useState,useSyncExternalStore} from 'react';
import {LinePage} from '../../app/line/Page';
import {startPrompt} from '../../app/line/BarHost';
import {authGeneration,onAccountChange} from '../../data/authBoundary';
import {liveClient} from '../../data/live/client';
import {lifeAccountGuard} from '../../data/life/lifeCommands';
import {getMode} from '../../data/mode';
import {BAR_ASSISTANTS,type BarAssistant,Button,Icon,IconButton,KolamLine,PageHead,Sheet} from '../../ui/line';
import './tasks.css';

export type WebTask = {
  ref:string; name:string; state:'active'|'paused'|'planning'|'closed';
  started_at:string|null; ended_at:string|null; pages:string[];
};

export function WebTasks() {
  const generation=useSyncExternalStore(onAccountChange,authGeneration);
  const query=useQuery({queryKey:['web-tasks',generation],retry:false,refetchInterval:30_000,
    queryFn:async({signal})=>{
      if (getMode()==='demo') return [];
      const verify=lifeAccountGuard();
      const {data,error}=await liveClient().rpc('life_web_tasks').abortSignal(signal);
      verify();
      if (error) throw error;
      return (data??[]) as WebTask[];
    }});
  if (!query.data) return <LinePage label="Tasks"><PageHead title="Tasks" back="/browser"/>
    <p className="ln-task-note" role="status">{query.isError?'Could not load your tasks.':'Loading tasks…'}</p>
    {query.isError && <Button onClick={()=>void query.refetch()}>Try again</Button>}</LinePage>;
  return <TasksView key={generation} tasks={query.data}/>;
}

const examples=['Find a kettle under ₹1,500','Fill this form, but don’t send it','Which books are due at the library?'];
const stamp=(iso:string|null)=>iso && new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',
  hour:'numeric',minute:'2-digit'}).format(new Date(iso));

export function TasksView({tasks,assistant}: {tasks:WebTask[];assistant?:BarAssistant}) {
  const name=BAR_ASSISTANTS[assistant??'other'];
  const [filter,setFilter]=useState<string|null>(null),[selected,select]=useState<string>();
  const shown=tasks.filter(t=>t.name.toLocaleLowerCase().includes(filter?.trim().toLocaleLowerCase()??''));
  const task=tasks.find(t=>t.ref===selected);
  return <LinePage label="Tasks" className="ln-web-tasks" placeholder={`Give ${name} a task`}
    subject="Help me plan this web task." assistant={tasks.length?assistant:undefined} web>
    {filter===null ? <PageHead title="Tasks" back="/browser" actions={tasks.length?
      <IconButton icon="search" label="Search tasks" onClick={()=>setFilter('')}/>:undefined}/> :
      <div className="ln-task-search"><IconButton icon="back" label="Close search" onClick={()=>setFilter(null)}/>
        <input type="search" autoFocus aria-label="Search tasks" placeholder="Search tasks" value={filter}
          onKeyDown={e=>{if(e.key==='Escape') setFilter(null);}} onChange={e=>setFilter(e.target.value)}/></div>}
    {!tasks.length && <section className="ln-task-empty">
      <KolamLine shape="row" total={5} done={0} width={220} height={42} unit={46} label={false}/>
      <h2>Give {name} something<br/> to do on the web</h2>
      <p>You can watch, take over or stop at any moment.</p>
      {examples.map(text=><Button key={text} kind="outline" onClick={()=>startPrompt(text)}>{text}</Button>)}
    </section>}
    {tasks.length>0 && !shown.length && <p role="status" className="ln-task-note">No matching tasks.</p>}
    {(['paused','active','planning','closed'] as const).map(state=>{
      const rows=shown.filter(t=>t.state===state);
      if (!rows.length) return null;
      const banner=state==='active'||state==='paused';
      return <section key={state} className="ln-task-group" data-state={state}>
        {!banner && <h2>{state==='planning'?'Planned':'Finished'}</h2>}
        {rows.map(t=><button type="button" key={t.ref} onClick={()=>select(t.ref)} className="ln-task-row">
          {banner ? <><span>{state==='paused'?'Needs you':(assistant ? name+' is on it' : 'In progress')}</span><strong>{t.name}</strong></> :
            <>{state==='planning'?<span className="ln-task-clock"><Icon name="clock"/></span>:
              <KolamLine total={3} done={3} now={false} shape="row" width={52} height={24} unit={15} label={false}/>}
              <span><strong>{t.name}</strong><span>{state==='planning'?'On your phone, you press Start':stamp(t.ended_at)??'Finished'}</span></span></>}
        </button>)}
      </section>;
    })}
    {task && <Sheet open title={task.name} onClose={()=>select(undefined)}>
      {task.started_at && <p>Started {stamp(task.started_at)}</p>}
      {task.ended_at && <p>Finished {stamp(task.ended_at)}</p>}
      {!!task.pages.length && <ul>{task.pages.map(page=><li key={page}>{page}</li>)}</ul>}
      <p>Tasks run on your phone while you watch.</p>
    </Sheet>}
  </LinePage>;
}
