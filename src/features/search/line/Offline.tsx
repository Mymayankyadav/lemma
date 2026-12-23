import type {Waiting} from '../../../data/outbox';
import {Icon} from '../../../ui/line';
import {WaitingItem} from './Unfinished';
import {waitingRow,type WaitingRow} from './waiting';
import './waiting.css';

type Props={
  rows:readonly Waiting[];connected:boolean;remove:(id:string)=>void;
  zone?:string;assistant?:string;extra?:readonly WaitingRow[];open?:(id:string)=>void;
  titleFor?:(job:Waiting)=>string|undefined;
};

export function Offline({rows,connected,remove,zone,assistant,extra=[],open,titleFor}:Props){
  const items=[...extra,...rows.filter(row=>row.status==='queued').map(row=>waitingRow(row,zone,titleFor))];
  return <div className="ln-write-scroll ln-offline">
    {!connected&&<header>
      <Icon name="wifioff" size={30}/>
      <div>
        <h1>You’re offline. It still works.</h1>
        <p>{'Money, tasks, notes and the timer go on, on this phone.'+
          (assistant?' A line for '+assistant+' waits until you open it.':'')}</p>
      </div>
    </header>}
    {items.length>0&&<>
      <h2>Waiting to go out</h2>
      {items.map(row=><WaitingItem key={row.id} row={row} open={open?()=>open(row.id):undefined}
        remove={()=>remove(row.id)}/>)}
    </>}
  </div>;
}
