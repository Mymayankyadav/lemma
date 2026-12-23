import {LinePage} from '../../../app/line/Page';
import {Button,Coming,Empty,Icon,IconButton,NotOpened,PageHead} from '../../../ui/line';
import {initial,number} from '../../../ui/line/words';
import type {KeptNote} from './keptNotes';
import './notes.css';

type Props={rows:readonly KeptNote[];suggestions:readonly KeptNote[];back:()=>void;search:()=>void;
  open:(note:KeptNote)=>void;menu:(note:KeptNote)=>void;makeTasks:()=>void;leave:()=>void;
  more?:()=>void;loading?:boolean;error?:boolean;retry?:()=>void};

export function NotesList({rows,suggestions,back,search,open,menu,makeTasks,leave,more,loading,error,retry}:Props){
  const count=suggestions.length;
  return <LinePage label="Kept notes" placeholder="Keep a thought" className="ln-kept-notes">
    <PageHead title="Kept notes" onBack={back} actions={<IconButton icon="search" size={24} label="Search notes" onClick={search}/>}/>
    <div className="ln-kept-list">
      {rows.map(row=><div className="ln-kept-row" key={row.id}>
        <button type="button" className="ln-kept-open" aria-label={row.title+' '+row.detail} onClick={()=>open(row)}>
          <span className="ln-kept-sign"><Icon name={row.sign} size={23}/></span>
          <span className="ln-kept-words"><strong>{row.title}</strong><span>{row.detail}</span></span>
        </button>
        <IconButton icon="more" size={24} label="Make it a task, a card, or drop it" onClick={()=>menu(row)}/>
      </div>)}
      {loading&&<Coming rows={3} height={72}/>}
      {error&&<NotOpened title="The notes haven’t opened" text="Your notes are still there. Try again." onRetry={retry??(()=>{})}/>}
      {!loading&&!error&&!rows.length&&<Empty title="No notes yet" text="Write a line in the bar and keep it as a note."/>}
    </div>
    {count>=2&&<section className="ln-kept-suggestions">
      <strong>{initial(number(count,{in:'sentence'}))+' of these look like tasks'}</strong>
      <div><Button small onClick={makeTasks}>Make them tasks</Button><Button small kind="outline" onClick={leave}>Leave them</Button></div>
    </section>}
    {more&&<div className="ln-kept-more"><Button kind="outline" disabled={loading} onClick={more}>Show more</Button></div>}
  </LinePage>;
}
