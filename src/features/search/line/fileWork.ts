import {useEffect,useMemo,useRef,useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {useNavigate} from 'react-router';
import {openBar} from '../../../app/line/barText';
import {done} from '../../../app/line/doneCard';
import {onAccountChange} from '../../../data/authBoundary';
import {propose,retainForBack,type Intake} from '../../../data/attachments/intake';
import {fileBarEnabled} from '../../../data/attachments/lineFiles';
import {stageReview} from '../../../data/attachments/fileReview';
import {useHome} from '../../../data/hooks';
import {quickCaptureId,quickCaptureProblem} from '../../../data/quick-captures/model';
import {taskFilesOn} from '../../../data/workflows/fileInputs';
import {isFlagOn} from '../../../flags';
import {isNative} from '../../../platform/native';
import {holdMoneyShare} from '../../../platform/share';
import {recentSession} from '../../../ui/v7/recentScope';
import {isMoneyLocked,useMoneyLocked} from '../../money/appLock';
import {fileChoices,problems,targetFor,type FileUse} from './fileRows';

type Review={id:string;draft:Intake;target?:FileUse;origin:string};
let review:Review|undefined;
export function reviewingFiles() {
  return review?.draft.current()&&fileBarEnabled()?review:undefined;
}
export function releaseFiles(){review=undefined;}
onAccountChange(releaseFiles);
if (typeof window!=='undefined') {
  window.addEventListener('lemma:locked',releaseFiles);
  window.addEventListener('pagehide',releaseFiles);
}
export const goBackToFiles=()=>requestAnimationFrame(()=>openBar());
type One={id:FileUse;refs:string[];revision:number};
type Options={draft:Intake;origin:string;clear:()=>void;inspect?:boolean;target?:FileUse};
export function useFileWork({draft,origin,clear,inspect,target}:Options) {
  const navigate=useNavigate(),client=useQueryClient();
  const owner=recentSession(),locked=useMoneyLocked();
  const home=useHome().data;
  const paths=home?.projects.filter(path=>!path.deletion&&!path.system&&path.current&&path.status!=='archived')??[];
  const [more,expand]=useState(false);
  const [message,say]=useState('');
  const [busy,wait]=useState(false),pending=useRef(false);
  const [single,select]=useState<One>();
  const [showPaths,choosePath]=useState<string>();
  const {items,revision,notice}=draft.get();
  const note=useRef<{key:string;id:string}|undefined>(undefined);
  const mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  useEffect(()=>{select(undefined);say('');choosePath(undefined);},[revision,locked]);
  const access={money:isFlagOn('money')&&!locked,investment:isFlagOn('moneyInvest'),reader:isFlagOn('reader'),
    workflows:taskFilesOn(),camera:isNative(),tutor:isFlagOn('tutorScratch')&&isFlagOn('tutorThreads')};
  const choices=fileChoices(items,access,more);
  const rows=useMemo(()=>problems(items,notice,target==='newPath',draft.pausedPages(revision)),[items,notice,target,draft,revision]);
  const selected=single?.revision===revision?single:undefined;
  const eligible=selected?items.filter(f=>selected.refs.includes(f.ref)):items;
  const openProblems=(target?:FileUse)=>{
    if (!draft.current()) return;
    retainForBack(draft);
    review={id:quickCaptureId(),draft,origin,target};
    void navigate('/?view=files',{state:{lineProblems:review.id}});
  };
  const current=()=>mounted.current&&draft.current()&&owner===recentSession()&&revision===draft.get().revision&&fileBarEnabled();
  const choose=async(id:FileUse,text='',only?:string,slug?:string)=>{
    if (pending.current || !current()) return;
    const allowed=fileChoices(items,access,true).some(choice=>choice.id===id);
    if (id==='more') {expand(true);return;}
    const destination=targetFor(id);
    if (!allowed||!destination) {say('Pick a different file.');return;}
    const money=['investmentImport','bankImport','payment','balance','receipt'].includes(id);
    if (money && isMoneyLocked()) return;
    const {acceptedRefs:refs,rejected}=propose(items,destination);
    if (only&&!refs.includes(only)) return;
    if (!inspect && !only && rejected.length && problems(items,notice,id==='newPath').length) {
      openProblems(id);return;
    }
    if (!only&&refs.length>1&&(id==='library'||id==='tutor'||money)) {
      select({id,refs,revision});say('Choose one file.');return;
    }
    if (id==='capture'&&!only&&rejected.length&&!inspect) {say(rejected[0].reason);return;}
    const ref=only??refs[0];
    if (id==='tutor'&&!slug&&paths.length!==1) {
      if (!paths.length) {say('Open a subject with a step first.');return;}
      choosePath(ref);say('Choose a subject.');return;
    }
    wait(true);pending.current=true;
    const visit=(to:string,state?:object)=>{
      if (!current()) return;
      retainForBack(draft);
      clear();
      releaseFiles();
      void navigate(to,{state,replace:!!inspect});
    };
    try {
      if (id==='tutor') {
        const path=slug?paths.find(p=>p.slug===slug):paths[0];
        if (!path?.current) throw Error('Open a step first.');
        const {stageTutorPhoto}=await import('../../tutor/linePhoto');
        if (!current()) return;
        const {to,state}=await stageTutorPhoto(draft,revision,ref,path.slug,path.current.code);
        visit(to,state);
        return;
      }
      const files=only?[await draft.resolveOne(destination,revision,ref)]:await draft.resolve(destination,revision,refs);
      if (!current()) return;
      if (id==='library') {
        const {stageLibrary}=await import('../../reader/library/lineImport');
        if (!current()||!isFlagOn('reader')) return;
        const {to,state}=stageLibrary(files[0],origin);
        visit(to,state);
      } else if (id==='newPath'||id==='workflowInput') {
        if (id==='workflowInput'&&!taskFilesOn()) return;
        stageReview(id,draft,revision,files);
        visit(id==='newPath'?'/projects/new':'/life?section=workflows');
      } else if (money) {
        if (!isFlagOn('money')||isMoneyLocked()||id==='investmentImport'&&!isFlagOn('moneyInvest')) return;
        if (id==='payment'||id==='balance') {
          const {evidenceOn,imageAllowed,stageScreenshot}=await import('../../../data/money/evidence');
          if (!current()||isMoneyLocked()||!isFlagOn('money')) return;
          if (evidenceOn()&&files.length===1&&imageAllowed(files[0])) {
            visit(stageScreenshot(files[0],id,'/money/share',()=>holdMoneyShare(files),
              ()=>draft.current()&&draft.get().revision===revision));
            return;
          }
        }
        holdMoneyShare(files);
        visit('/money/share');
      } else if (id==='capture') {
        const ids=only?[only]:refs;
        const attachments=files.map((file,index)=>({id:ids[index],file,name:file.name}));
        const problem=quickCaptureProblem(text,attachments);
        if (problem) {say(problem);return;}
        const key=JSON.stringify([ids,text]);
        if (note.current?.key!==key) note.current={key,id:quickCaptureId()};
        const {getQuickCaptureApi}=await import('../../../data/quick-captures');
        if (!current()) return;
        const api=getQuickCaptureApi();
        const saved=await api.save({id:note.current.id,body:text,files:attachments});
        if (!current()) return;
        for(const id of ids) draft.remove(id);
        clear();
        if (inspect) {releaseFiles();void navigate(-1);}
        const refresh=()=>{for (const key of ['quick-captures','home','proposals']) void client.invalidateQueries({queryKey:[key]});};
        refresh();
        done({title:'Kept as a note',onUndo:api.undoCreate?()=>{
          if (owner!==recentSession()) return;
          void api.undoCreate!(saved).then(result=>{
            if (owner!==recentSession()) return;
            refresh();
            done(result==='changed'?{title:'This note has changed since. It was kept.',fault:true}:{title:'Taken back'});
          },()=>{if (owner===recentSession()) done({title:'Couldn’t take this back.',fault:true});});
        }:undefined});
      }
    } catch {
      if (mounted.current&&owner===recentSession()) say('That didn’t go through. Your files are still here.');
    } finally {pending.current=false;if (mounted.current) wait(false);}
  };
  return {choices,allChoices:fileChoices(items,access,true),rows,busy,message,choose,openProblems,items:eligible,
    select:selected?(ref:string)=>void choose(selected.id,'',ref):undefined,
    paths:showPaths?paths.map(p=>({title:p.title,slug:p.slug,pick:()=>void choose('tutor','',showPaths,p.slug)})):undefined};
}
