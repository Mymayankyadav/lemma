import {RowButton} from './Panel';
import {areas,choices,type Area,type FoundModel,type Row} from './rows';

function Position({at,total}:{at:number;total:number}) {
  const width = 110, gap = Math.min(26,78/Math.max(total-1,1)), r = gap*.4;
  const x = (i:number) => (width-(total-1)*gap)/2+i*gap;
  return <svg width={width} height="40" viewBox="0 0 110 40" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
    {Array.from({length:total},(_,i) => {
      const cx = x(i);
      if (i>=at-1) return <circle key={i} cx={cx} cy="20" r={r} strokeDasharray={i===at-1?'4 3':undefined} opacity={i>=at?.5:1}/>;
      if (i%2) return null;
      if (i===at-2) return <circle key={i} cx={cx} cy="20" r={r}/>;
      const mid = cx+gap/2, right=cx+gap;
      return <path key={i} d={`M${mid} 20 C${cx} ${20-2*r} ${cx-r} ${20-r} ${cx-r} 20 S${cx} ${20+2*r} ${mid} 20 S${right+r} ${20-2*r} ${right+r} 20 S${right} ${20+2*r} ${mid} 20`}/>;
    })}
  </svg>;
}
export function Found({model,pulled,pick,selected,filter}:{model:FoundModel;pulled:boolean;pick:(row:Row)=>void;
  selected?:string;filter:(scope:Area)=>void}) {
  const {rows,empty} = choices(model,pulled);
  const top = model.hits[0];
  return <>
    <div className="ln-write-scroll ln-write-results">
      {empty && <h2>{model.privateMoney?'Money':'Nothing here is called “'+model.query+'”.'}</h2>}
      {rows.map(row => <RowButton key={row.id} row={row} active={row.id===selected} onPick={pick}/>)}
    </div>
    {top && <button type="button" className="ln-write-best" data-active={top.id===selected||undefined} onClick={() => pick(top)}>
      <span><strong>{top.title}</strong>{top.detail && <span>{top.detail}</span>}</span>
      {top.step && <Position {...top.step}/>}
    </button>}
    {pulled && <div className="ln-write-scopes">{(Object.keys(areas) as Area[]).map(area =>
      <button type="button" key={area} aria-pressed={model.scope===area} onClick={() => filter(area)}>{areas[area]}</button>)}</div>}
  </>;
}
