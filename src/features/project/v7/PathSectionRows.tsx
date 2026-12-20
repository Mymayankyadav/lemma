import {ChevronRight} from 'lucide-react';

export function PathSectionRows({sessions,sources,cards,exam,onOpen}:{
 sessions:number;sources:number;cards:number;exam:boolean;onOpen:(section:'Sessions'|'Sources'|'Cards'|'Exam')=>void;
}){
 const rows=[{name:'Sessions',count:sessions},{name:'Sources',count:sources},{name:'Cards',count:cards}] as const;
 return <section aria-label="Path sections" className="v7-path-section-rows">
  {exam&&<button type="button" className="v7-card v7-path-section-row" onClick={()=>onOpen('Exam')}><strong>Exam</strong><ChevronRight aria-hidden="true"/></button>}
  {rows.map(row=><button key={row.name} type="button" className="v7-path-section-row" onClick={()=>onOpen(row.name)}><span>{row.name}</span><span>{row.count}</span><ChevronRight aria-hidden="true"/></button>)}
 </section>;
}
