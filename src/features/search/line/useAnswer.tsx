import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {useNavigate} from 'react-router';
import type {Part} from '../../../actions';
import type {Question} from '../../../actions/questions';
import {run} from '../../../actions/run';
import type {LineInput} from '../../../app/line/BarHost';
import {done} from '../../../app/line/doneCard';
import {getStudyApi} from '../../../data/study';
import {getMode} from '../../../data/mode';
import {recentSession,recentStorageKey} from '../../../ui/v7/recentScope';
import {Row} from '../../../ui/line';
import {periodFor} from '../../progress-v6/model';
import {pinAnswer,pinnedAnswers,rememberBarLine} from '../history';
import {Answer} from './Answer';
import {freeAnswer,spendingAnswer,studyAnswer,type AnswerData} from './answers';
import {availableRange} from './barPlanner';
import {moneyLocked} from './readingResult';
import type {PreviewInput} from './readingWords';

function preferTable(session:string) {
  try {return localStorage.getItem(recentStorageKey('lemma.line.answer-table',session)??'')==='1';}
  catch {return false;}
}

type Args={input:LineInput;session:string;lead?:Part;context:PreviewInput;clear:()=>void;visible:boolean;alternative?:ReactNode};

export function useAnswer({input,session,lead,context,clear,visible,alternative}:Args) {
  const {update,value,page}=input;
  const navigate=useNavigate(),client=useQueryClient();
  const question=visible && lead && (lead.action==='freeTime'||lead.action==='studyTime'||lead.action==='spent')
    ? lead.values.question:undefined;
  const key=question?JSON.stringify([session,page,question]):'';
  const active=useRef('');
  const [table,setTable]=useState(()=>preferTable(session));
  const [answer,show]=useState<{key:string;data?:AnswerData}>();
  const [busy,wait]=useState(false);
  const pending=useRef(false);
  useLayoutEffect(()=>{
    active.current=key;
    show(undefined);
    return ()=>{active.current='';};
  },[key]);
  if (!question || !lead) return;
  const money=question.kind==='spent';
  const owner=()=>recentSession()===session;
  const live=()=>active.current===key && owner();
  const data=answer?.key===key ? (money?spendingAnswer(question,context):answer.data):null;
  const locked=money && (!context.known.money?.enabled||context.known.money.locked||moneyLocked());
  const give=(query:string)=>update(v=>({...v,text:query,touched:true,pulled:false,source:'shared',open:true}));
  const ask=(query:string)=>{if (!money) input.ask(query);};
  if (data && !locked) {
    const query=question.query;
    return {dialog:<Answer data={data} query={query} table={table} clear={clear} edit={()=>show(undefined)}
      ask={()=>ask(query)} start={()=>give('25 min')}
      keep={money||pinnedAnswers(session).some(row=>row.query===query)?undefined:()=>{
        if (!live() || !pinAnswer(query,true,session)) return;
        clear();
        done({title:'Kept',detail:'It’s with your pinned lines',onUndo:()=>{
          if (owner() && pinAnswer(query,false,session)) done({title:'Taken back'});
        }});
      }}
      openDay={date=>{clear();void navigate('/calendar?view=day&date='+date);}}
      switchView={()=>{
        if (!live()) return;
        setTable(!table);
        try {
          const key=recentStorageKey('lemma.line.answer-table',session);
          if (key) localStorage.setItem(key,table?'0':'1');
        } catch { /* Keep this choice for the open panel only. */ }
      }}/>}
  }

  const load=async(q:Question)=>{
    if (!live()) return;
    const {zone,clock}=context;
    if (q.kind==='spent') return spendingAnswer(q,context);
    if (q.kind==='freeTime') return freeAnswer(q,context,await availableRange(q.from,q.through,zone,session));
    const period=periodFor('7',new Date(clock),zone);
    const queryKey=['study-entries','bar-answer',session,zone,period.days[0]];
    const stored=client.getQueryData<Awaited<ReturnType<ReturnType<typeof getStudyApi>['listStudyEntries']>>>(queryKey);
    const entries=getMode()!=='demo' && !navigator.onLine ? stored :
      await getStudyApi().listStudyEntries(period.span);
    if (!entries || !live()) return;
    client.setQueryData(queryKey,entries);
    return studyAnswer(q,context,entries);
  };
  const submit=async()=>{
    if (!live()||pending.current) return;
    if (locked || money && moneyLocked()) {void navigate('/money');return;}
    pending.current=true;wait(true);
    try {
      let requested:Question|undefined;
      // Reading a question twice must recalculate it, even if the words have not changed.
      await run({...lead},{zone:context.zone,private:true,getLocation:()=>page,navigate,current:live,
        get moneyLocked(){return money && moneyLocked();},showAnswer:q=>{requested=q;}});
      if (!requested || !live()) return;
      const data=await load(requested);
      if (!live()) return;
      if (!data) throw Error('No complete answer');
      // A local amount is recalculated on render, never copied into state or history.
      if(!money)void rememberBarLine(question.query,'answer',{session,private:input.frame.tone==='private',money});
      show({key,data:money?undefined:data});
    } catch {
      if (live()) done({title:'That didn’t go through',detail:'Nothing was changed. Your line is still here.',fault:true});
    } finally {pending.current=false;wait(false);}
  };
  const title=locked?'Money is locked':question.query;
  return {bar:{button:locked?'Unlock':'Show',label:title,allowEnter:!locked&&value.source==='typed',
    ask,disabled:busy,submit,panel:<div className="ln-write-scroll"><Row title={title}/>{alternative}</div>}};
}
