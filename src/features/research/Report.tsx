import {useState} from 'react';
import {startPrompt} from '../../app/line/BarHost';
import {useLineFrame} from '../../app/line/frameState';
import {getQuickCaptureApi} from '../../data/quick-captures';
import {quickCaptureId,QUICK_CAPTURE_TEXT_LIMIT} from '../../data/quick-captures/model';
import {getStudyApi} from '../../data/study';
import {BAR_ASSISTANTS,type BarAssistant,Button,IconButton,PageHead,Sheet} from '../../ui/line';
import {researchHref} from './links';
import type {ResearchSourceRow} from './model';
import {putDates,reportView,sourceLink,undoDates,type SavedEntry} from './report';
import './report.css';

const confidence={agree:'two pages agree',own_page:'its own page',differs:'Differs from its web page',did_not_open:'Did not open'};
const dateLabel=(value:string)=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',
  timeZone:'UTC'}).format(new Date(value));

export function Report({question,markdown,sources,zone,calendar=getStudyApi,reader,assistant}:{
  assistant?:BarAssistant;
  question:string;markdown:string;sources:ResearchSourceRow[];zone:string;calendar?:()=>Parameters<typeof putDates>[0];reader:string;
}) {
  const [capture]=useState(quickCaptureId);
  const [saved,setSaved]=useState(false),[message,say]=useState('');
  const [preview,show]=useState(false),[busy,lock]=useState(false);
  const [added,setAdded]=useState<SavedEntry[]>([]);
  const {summary,rows,notes,citations,entries}=reportView(markdown,sources);
  useLineFrame({placeholder:'Ask '+BAR_ASSISTANTS[assistant??'other']+' about this report',subject:question,assistant,web:true});
  function refs(numbers:number[]) {
    return numbers.map(n=><a key={n} aria-label={'Source '+n} className="ln-cite"
      href={sourceLink(citations.get(n)!)!} target="_blank" rel="noopener noreferrer">{n}</a>);
  }
  async function change(undo=false) {
    if (busy) return;
    show(false); lock(true); say('');
    try {
      if (undo) await undoDates(calendar(),added,setAdded);
      else await putDates(calendar(),zone,entries,setAdded);
      say(undo?'Removed the calendar entries.':'Added to your calendar.');
    } catch {say('Could not finish updating your calendar. Check the entries already saved.');}
    finally {lock(false);}
  }
  async function share() {
    try {
      if (navigator.share) await navigator.share({title:question,text:markdown});
      else {await navigator.clipboard.writeText(markdown);say('Report copied.');}
    } catch (e) { if (!(e instanceof DOMException && e.name==='AbortError')) say('Could not share this report.'); }
  }
  async function keep() {
    if (saved || busy) return;
    lock(true);
    const url=new URL(window.location.href);
    url.search='';url.hash='/read/'+encodeURIComponent(reader);
    const body=markdown.length<=QUICK_CAPTURE_TEXT_LIMIT?markdown:question+'\n'+summary.slice(0,2000)+'\n'+url.href;
    try {
      await getQuickCaptureApi().save({id:capture,body,files:[]});
      setSaved(true);
      say(body===markdown?'Kept in your notes.':'Saved the summary and a link to the full report in your notes.');
    } catch {say('Could not keep this report. Try again.');}
    finally {lock(false);}
  }
  return <article className="ln-report" aria-labelledby="report-heading">
    <PageHead title={<span id="report-heading">What I found</span>} back={researchHref()}
      actions={<><IconButton icon="share" label="Share or export" onClick={()=>void share()}/>
        <IconButton icon={saved?'check':'bookmark'} label={saved?'Kept':'Keep it'} disabled={busy || saved} onClick={()=>void keep()}/></>}/>
    <div className="ln-report-paper">
      <p className="ln-report-summary">{summary}</p>
      {rows.length>0 && <table aria-label="Findings"><thead><tr><th>Finding</th><th>Source</th></tr></thead>
        <tbody>{rows.map(({text,refs:links},i)=><tr key={i}><td>{text}</td><td>{refs(links)}</td></tr>)}</tbody>
      </table>}
      {notes.map(({text,refs:links},i)=><p key={i} className="ln-report-note">{text} {refs(links)}</p>)}
      {!!citations.size && <h2>Where it comes from</h2>}
      {[...citations].map(([n,source])=><a key={n} className="ln-report-source"
          href={sourceLink(source)!} target="_blank" rel="noopener noreferrer">
        <b>{n}</b><span><strong>{source.title}</strong><small>
          {source.fetched_at && <>Read <time dateTime={source.fetched_at}>{dateLabel(source.fetched_at)}</time></>}
          {source.finding && (source.fetched_at?', ':'')+confidence[source.finding.confidence]}
        </small></span>
      </a>)}
      <div className="ln-report-actions">
        {entries.length>0 && !added.length && <Button grow disabled={busy} onClick={()=>show(true)}>Put the dates in</Button>}
        {!!added.length && <Button grow disabled={busy} onClick={()=>void change(true)}>Undo</Button>}
        <Button kind="quiet" onClick={()=>startPrompt('')}>Ask more</Button>
      </div>
      {message && <p role="status">{message}</p>}
    </div>
    {preview && <Sheet open title="Put the dates in" onClose={()=>show(false)}>
      <ol>{entries.map(({title,date},i)=><li key={i}><strong>{title}</strong><p>{dateLabel(date)} · 09:00–09:30 · {zone}</p></li>)}</ol>
      <Button onClick={()=>void change()}>Add to calendar</Button>
    </Sheet>}
  </article>;
}
