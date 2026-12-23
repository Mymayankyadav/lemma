import {Icon} from '../../../ui/line';
import {RowButton} from './Panel';
import {areas,choices,type Area,type FoundModel,type Row} from './rows';

function Position({at,total}:{at:number;total:number}) {
  const count = Math.max(1,Math.min(total,20));
  const gap = Math.min(26,78/Math.max(1,count-1));
  const radius = gap*.4;
  const x = (i:number) => (110-(count-1)*gap)/2+i*gap;
  const now = Math.ceil(at*count/total);
  return <svg width="110" height="40" viewBox="0 0 110 40" aria-hidden="true">
    {Array.from({length:count},(_,i) => {
      const cx = x(i), current = i===now-1, finished = i<now-1;
      return <g key={i}>
        {finished && i%2===0 && (i+1===now-1 ?
          <circle cx={cx} cy="20" r={radius} fill="none" stroke="currentColor" strokeWidth={radius*.31}/> :
          <path fill="none" stroke="currentColor" strokeWidth={radius*.31} strokeLinejoin="round"
            d={[-1,1].map(side => {
              const middle=cx+gap/2, center=middle+side*gap/2, outer=center+side*radius;
              const knee=middle+side*radius*.406, bend=center-side*radius*.5;
              return `M${middle} 20 C${knee} ${20-radius*.54} ${bend} ${20-radius} ${center} ${20-radius} `+
                `C${center+side*radius*.5} ${20-radius} ${outer} ${20-radius*.5} ${outer} 20 `+
                `S${center+side*radius*.5} ${20+radius} ${center} ${20+radius} `+
                `S${knee} ${20+radius*.54} ${middle} 20`;
            }).join(' ')}/>)}
        <circle cx={cx} cy="20" r={Math.min(current?5.7:3,radius*.65)} fill={current||finished?'var(--ln-marigold)':'var(--ln-neel-pale)'} opacity={current||finished?1:.86}/>
      </g>;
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
      <button type="button" key={area} aria-pressed={model.scope===area} onClick={() => filter(area)}>{model.scope===area && <Icon name="check" size={19}/>}{areas[area]}</button>)}</div>}
  </>;
}
