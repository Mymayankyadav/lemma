import {Fragment,useLayoutEffect,useRef} from 'react';
import {inside,stepInto,type FoundWays,type Way} from '../../../app/line/ways';
import {slashExamples} from '../../../actions/examples';
import {Icon} from '../../../ui/line';
import {LINE_ICONS,type LineIconName} from '../../../ui/line/iconPaths';

export type WayChoice={key:string;name:string;detail:string;sign:string;into?:string;way?:Way;write?:string;search?:boolean};
export function wayChoices(table:readonly Way[],line:string,found:FoundWays) {
  const describe=(way:Way):WayChoice=>({key:way.path,name:way.name,detail:way.path,sign:way.sign,way,
    into:inside(table,way.path).length?stepInto(way):undefined});
  const rows:WayChoice[]=found.words.map(word=>({key:'word:'+word,name:'/'+word,
    detail:slashExamples[word],sign:'enter',write:'/'+word+' '}));
  rows.push(...found.rows.map(describe));
  const best=found.best?describe(found.best):undefined;
  const empty=!rows.length&&!best&&!found.opens&&!found.runs;
  if(empty){
    const query=line.slice(1);
    rows.push({key:'search',name:'Look for “'+query+'” in Lemma',detail:'Cards, tasks, notes and pages',sign:'search',search:true,write:query},
      {key:'all',name:'All places',detail:'/',sign:'list',write:'/'});
  }
  return {line,rows,best,empty,entries:best?[...rows,best]:rows};
}

type Props={view:ReturnType<typeof wayChoices>; active?:string;ready?:boolean; pick:(choice:WayChoice)=>void;write:(line:string)=>void};

function WayButton({row,best,active,pick,write}:{row:WayChoice;best?:boolean}&Pick<Props,'active'|'pick'|'write'>){
  const sign:LineIconName=Object.hasOwn(LINE_ICONS,row.sign)?row.sign as LineIconName:'list';
  return <div className="ln-way" data-best={best||undefined} data-current={row.key===active||undefined}
    style={best?{background:'var(--ln-'+(row.way?.tone??'neel')+')'}:undefined}>
    <button type="button" data-way={row.key} data-way-to={row.way?.to.startsWith('/')?row.way.to:undefined}
      aria-label={row.search?undefined:row.name+', '+row.detail}
      onClick={()=>pick(row)} className="ln-way-open">
      {!best&&<span className="ln-write-sign"><Icon name={sign} size={23}/></span>}
      <span className="ln-way-words">
        <strong>{row.name}</strong>
        <span>{row.way?row.detail.slice(1).split('/').map((part,i,parts)=>
          <Fragment key={i}>{i===0&&'/'}{part}{i+1<parts.length&&<>/<wbr/></>}</Fragment>):row.detail}</span>
      </span>
      {!row.search&&<span className="ln-way-space" aria-hidden="true"/>}
    </button>
    {row.into&&<button type="button" className="ln-way-into" aria-label={'What is in '+row.name}
      onClick={()=>write(row.into!)}><Icon name="next" size={21}/></button>}
  </div>;
}

/** Keep the field and best match fixed. When the list is longer than the
 * available space, leave half of a row to indicate the scroll direction. */
export function Ways({view,active,pick,write,ready}:Props) {
  const root=useRef<HTMLDivElement>(null);
  const selected=useRef(active);
  selected.current=active;
  useLayoutEffect(()=>{
    const list=root.current!;
    const panel=list.closest<HTMLElement>('.ln-writing-panel');
    const field=panel?.querySelector<HTMLElement>('.ln-writing-field');
    if(!panel||!field)return;
    const best=panel.querySelector<HTMLElement>('.ln-way[data-best]');
    const measure=()=>{
      const styles=getComputedStyle(panel);
      const available=Math.floor((parseFloat(styles.maxHeight)||window.innerHeight-70)-parseFloat(styles.paddingTop)
        -field.offsetHeight-(best?.offsetHeight??0));
      const rows=Array.from(list.children,child=>child.getBoundingClientRect().height);
      const total=rows.reduce((a,b)=>a+b,0);
      if(total<=available)list.style.removeProperty('max-height');
      else {
        // Include the separator before the first visible half-row. The
        // topmost row alone has no rule, so its own height is one rule short.
        const rule=list.querySelector<HTMLElement>('.ln-way + .ln-way');
        let head=rule&&!best?parseFloat(getComputedStyle(rule).borderTopWidth)||0:0,limit=0;
        for(const height of (best?rows.reverse():rows)){
          if(head+height/2>available)break;
          limit=head+height/2;
          head+=height;
        }
        list.style.maxHeight=Math.ceil(limit||Math.max(0,available))+'px';
      }
      if(!selected.current)list.scrollTop=best?list.scrollHeight:0;
    };
    measure();
    const watcher=typeof ResizeObserver==='function'?new ResizeObserver(measure):undefined;
    for(const element of [field,...list.children,...(best?[best]:[])])watcher?.observe(element);
    window.addEventListener('resize',measure);
    return ()=>{watcher?.disconnect();window.removeEventListener('resize',measure);};
  },[view]);
  useLayoutEffect(()=>{
    root.current?.querySelector<HTMLElement>('[data-current]')?.scrollIntoView?.({block:'nearest'});
  },[active]);
  return <>
    <div className="ln-write-scroll ln-ways" data-way-ready={ready||undefined} ref={root}>
      {view.empty&&<h2>No place is called “{view.line}”.</h2>}
      {view.rows.map(row=><WayButton key={row.key} row={row} active={active} pick={pick} write={write}/>)}
    </div>
    {view.best&&<WayButton best row={view.best} active={active} pick={pick} write={write}/>}
  </>;
}
