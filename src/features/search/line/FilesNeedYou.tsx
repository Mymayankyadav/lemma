import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useLocation,useNavigate} from 'react-router';
import {addLocal,addPicked,localSource,nativePick} from '../../../data/attachments/lineFiles';
import type {Intake} from '../../../data/attachments/intake';
import {recentSession} from '../../../ui/v7/recentScope';
import {openPages,pageRange,pageEstimate} from '../../reader/library/pickPages';
import {goBackToFiles,releaseFiles,reviewingFiles,useFileWork} from './fileWork';
import {LinePage} from '../../../app/line/Page';
import {Button,Icon,IconButton} from '../../../ui/line';
import {initial,number} from '../../../ui/line/words';
import {remedies,type FileProblem} from './fileRows';
import './files.css';

const count=(n:number)=>number(n,{in:'sentence'});
type Props={rows:readonly FileProblem[];good:number;close:()=>void;act:(row:FileProblem)=>void;
  leave:()=>void;go:()=>void;busy?:boolean;notice?:string};
export function FileReasons({rows,good,close,act,leave,go,busy,notice}:Props) {
  const title=rows.length===1?'One file needs you':rows.length?initial(count(rows.length))+' files need you':'Your files are ready';
  return <LinePage label={title} className="ln-blocked-files">
    <header className="ln-page-head" data-lead="">
      <IconButton icon="close" size={26} label="Close" onClick={close}/>
      <div className="ln-page-head-words"><h1 className="ln-title">{title}</h1>
        {good>0&&<div className="ln-sub">The other {count(good)} {good===1?'is in, and works':'are in, and work'} already</div>}</div>
    </header>
    <div className="ln-file-problems">
      {rows.map(item=><section key={item.ref}>
        <div><div><strong>{item.name}</strong>{item.detail&&<span>{item.detail}</span>}</div>
          <Button small disabled={busy} onClick={()=>act(item)}>{remedies[item.kind][1]}</Button>
        </div>
        <p><Icon name="warn" size={21}/><span>{remedies[item.kind][0]}</span></p>
      </section>)}
      {notice&&<p role="status">{notice}</p>}
    </div>
    <footer>
      <p>Books and notes go in as PDF, EPUB, Markdown or LaTeX. The bar holds five files at a time, a new subject takes as many as you like.</p>
      <div>{rows.length>0&&<Button kind="outline" disabled={busy} onClick={leave}>
        {rows.length>1?'Leave all '+count(rows.length):'Leave it'}
      </Button>}
        {good>0&&<Button grow disabled={busy} onClick={go}>Go on with {count(good)}</Button>}</div>
    </footer>
  </LinePage>;
}

type Document=Awaited<ReturnType<typeof openPages>>;
function PageImage({pages,index}:{pages:Document;index:number}) {
  const box=useRef<HTMLSpanElement>(null);
  const [src,set]=useState<string>();
  useEffect(()=>{
    let url:string|undefined;
    const signal=new AbortController();
    const draw=()=>void pages.thumbnail(index,signal.signal).then(image=>{
      if (signal.signal.aborted) return;
      url=URL.createObjectURL(image);
      set(url);
    },()=>{});
    const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
      if (!entries.some(entry=>entry.isIntersecting)) return;
      observer?.disconnect();
      draw();
    }):undefined;
    if (observer) observer.observe(box.current!);else draw();
    return ()=>{observer?.disconnect();signal.abort();if (url) URL.revokeObjectURL(url);};
  },[index,pages]);
  return <span ref={box}>{src&&<img src={src} alt=""/>}</span>;
}

function PickPages({draft,item,close,finish}:{draft:Intake;item:FileProblem;close:()=>void;finish:()=>void}) {
  const [pages,setPages]=useState<Document>();
  const [first,start]=useState<number>(),[last,end]=useState<number>();
  const [progress,tick]=useState<number>();
  const [problem,warn]=useState('');
  const signal=useRef<AbortController|null>(null);
  const file=localSource(draft,item.ref);
  useEffect(()=>{
    if (!file) return;
    const stop=new AbortController();
    signal.current=stop;
    void openPages(file,stop.signal).then(doc=>{if (!stop.signal.aborted) setPages(doc);},
      ()=>{if (!stop.signal.aborted) warn('Pick the file again.');});
    const off=draft.subscribe(()=>{if (localSource(draft,item.ref)!==file) stop.abort();});
    return ()=>{off();stop.abort();};
  },[file,draft,item.ref]);
  const pick=(index:number)=>{
    warn('');
    if (first&&!last&&pages) {
      try {pageRange(first,index,pages.count);end(index);}
      catch {warn('Pick up to 60 pages.');}
    } else {start(index);end(undefined);}
  };
  const chosen=first&&pages?pageRange(first,last??first,pages.count):null;
  const write=async()=>{
    const stop=signal.current;
    if (!stop || stop.signal.aborted || !pages || !chosen || progress!==undefined) return;
    tick(0);warn('');
    try {
      const replacement=await pages.extract(chosen.start,chosen.end,tick);
      if (stop.signal.aborted||!draft.current()||localSource(draft,item.ref)!==file) return;
      addLocal(draft,[replacement],item.ref);
      finish();
    } catch {
      if (stop.signal.aborted) return;
      warn('This selection could not be made. Pick fewer pages.');
      tick(undefined);
    }
  };
  return <LinePage label="Pick pages" className="ln-page-picker">
    <header className="ln-page-head" data-lead="">
      <IconButton icon="close" label="Close" onClick={()=>{signal.current?.abort();close();}}/>
      <div><h1 className="ln-title">{chosen?'Pages '+chosen.start+' to '+chosen.end:'Pick pages'}</h1>
        <span className="ln-sub">{chosen&&pages&&file?pageEstimate(chosen.length,pages.count,file.size):item.name}</span>
      </div>
    </header>
    {problem&&<p role="alert">{problem}</p>}
    {pages&&progress===undefined&&<>
      <Button disabled={!chosen} onClick={()=>void write()}>Use these pages</Button>
      <div className="ln-page-grid">{Array.from({length:pages.count},(_,index)=>index+1).map(n=>
        <button type="button" key={n} aria-pressed={!!chosen&&n>=chosen.start&&n<=chosen.end} onClick={()=>pick(n)}>
          <PageImage pages={pages} index={n}/><span>{n}</span>
        </button>)}</div>
    </>}
    {progress!==undefined&&<p role="status">{progress} of {chosen?.length} pages</p>}
  </LinePage>;
}
type Review=NonNullable<ReturnType<typeof reviewingFiles>>;
function ReviewPage({review}:{review:Review}) {
  const {draft}=review;
  const navigate=useNavigate();
  const [chosen,pick]=useState<FileProblem>();
  const [notice,say]=useState('');
  const picker=useRef<HTMLInputElement>(null);
  const replace=useRef<string|undefined>(undefined);
  const state=useSyncExternalStore(draft.subscribe,draft.get);
  const work=useFileWork({draft,clear:()=>{},inspect:true,target:review.target,origin:review.origin});
  const rows=work.rows;
  const ok=state.items.filter(item=>!rows.some(row=>row.ref===item.ref));
  const close=()=>{
    releaseFiles();
    void navigate(-1);
    goBackToFiles();
  };
  const act=(item:FileProblem)=>{
    if (item.kind==='stopped') {draft.resumePages(item.ref,state.revision);return;}
    if (item.kind==='pages'&&localSource(draft,item.ref)) {pick(item);return;}
    if (item.kind==='unknown'||item.kind==='picture') {
      void work.choose(item.kind==='unknown'?'capture':'tutor','',item.ref);
      return;
    }
    if (item.kind==='sixth') {say('Take one file out, then add another.');return;}
    replace.current=item.ref;
    if (!nativePick()||item.kind==='pages') picker.current?.click();
    else void addPicked(recentSession(),undefined,draft,item.ref).catch(()=>say('Pick the file again.'));
  };
  if (chosen&&localSource(draft,chosen.ref)) return <PickPages draft={draft} item={chosen} close={()=>pick(undefined)} finish={close}/>;
  if (work.paths) return <LinePage label="Choose a subject" className="ln-page-picker">
    <IconButton icon="close" label="Close" onClick={close}/><h1 className="ln-title">Choose a subject</h1>
    {work.paths.map(row=><Button key={row.slug} onClick={row.pick}>{row.title}</Button>)}
  </LinePage>;
  return <><input type="file" hidden ref={picker} onChange={e=>{
    const file=e.currentTarget.files?.[0];e.currentTarget.value='';
    if (file&&replace.current) addLocal(draft,[file],replace.current);
  }}/>
    <FileReasons rows={rows} good={ok.length} busy={work.busy} notice={notice||work.message} close={close} act={act}
      leave={()=>{for (const item of rows) draft.remove(item.ref);close();}}
      go={()=>review.target?void work.choose(review.target):close()}/></>;
}
export default function FilesNeedYou() {
  const review=reviewingFiles(),location=useLocation(),navigate=useNavigate();
  if (!review||location.state?.lineProblems!==review.id) return <LinePage label="Files" className="ln-page-picker">
    <IconButton icon="close" label="Close" onClick={()=>void navigate('/')}/><h1 className="ln-title">Pick the files again.</h1>
  </LinePage>;
  return <ReviewPage review={review}/>;
}
