import {Chips,RowButton} from './Panel';
import {carryOn,type IdleFacts,type Row} from './rows';

export interface IdleProps {
  facts:IdleFacts;
  pulled:boolean;
  suggestions:readonly string[];
  pick:(row:Row) => void;
  write:(line:string) => void;
  all:() => void;
  go?:() => void;
}
export function Idle({facts,pulled,suggestions,pick,write,all,go}:IdleProps) {
  const rows = carryOn(facts,pulled);
  return <div className="ln-write-scroll ln-write-idle">
    {!!rows.length && <>
      <h2>Carry on</h2>
      {rows.map(row => <RowButton key={row.id} row={row} detail onPick={pick}/>)}
    </>}
    <div className="ln-write-head"><h2>Lines that work here</h2>
      {!pulled && <button type="button" onClick={all}>All of them</button>}</div>
    <Chips values={suggestions.slice(0,pulled ? 6 : 3)} write={write} go={go}/>
    {pulled && <button type="button" className="ln-write-all" onClick={all}>Everything it understands</button>}
  </div>;
}
