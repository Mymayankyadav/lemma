import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {LineInput} from '../../../app/line/BarHost';
import {blank} from '../../../app/line/barText';
import {done} from '../../../app/line/doneCard';
import {drafts,type Draft} from '../../../actions/drafts';
import {forgetIntake,Intake,intakeMounted,retainForBack,retainedIntake} from '../../../data/attachments/intake';
import {looksLikeBrowserSearchSecret} from '../../../platform/browser';
import {recentSession} from '../../../ui/v7/recentScope';
import type {useIntake} from '../../attachments/AttachmentRow';
import {statement} from './fileRows';

export function filesFor(row:Draft) {
  return row.intakeId&&row.files?.length?retainedIntake(row.intakeId):undefined;
}

export function useLeft(input:LineInput,intake:ReturnType<typeof useIntake>,withFiles:boolean,locked:boolean,amount:boolean) {
  const {page,frame,value,update}=input;
  const {state,draft,setDraft}=intake;
  const owner=recentSession();
  const current=()=>owner===recentSession();
  const enabled=frame.tone!=='private'&&page!=='/?view=files';
  const [rows,list]=useState<Draft[]>([]);
  const [id,choose]=useState<string>(()=>crypto.randomUUID());
  const [ready,show]=useState('');
  const money=amount||!!(withFiles&&state.items.some(statement));
  const wasLocked=useRef(locked);
  const touched=useRef(value.touched);
  useLayoutEffect(()=>{touched.current=value.touched;},[value.touched]);

  useLayoutEffect(()=>{
    if(locked&&!wasLocked.current&&money) update(blank);
    wasLocked.current=locked;
  },[locked,money,update]);

  useEffect(()=>{
    if(!enabled) return;
    let live=true;
    void drafts.list(locked).then(items=>{
      if(!live||!current())return;
      list(items);
      const found=items.find(row=>row.page===page&&!row.kept&&
        (withFiles&&state.items.length?row.intakeId===draft.draftId:!row.files?.length));
      if(found&&!touched.current){
        choose(found.id);
        update(v=>v.touched?v:{...v,text:found.text,source:'shared'});
      }
      show(page);
    },()=>{if(live&&current())show(page);});
    return ()=>{live=false;};
  },[enabled,page,locked,owner,update]);

  useEffect(()=>{
    if(!enabled||!value.open||ready!==page)return;
    let live=true;
    void drafts.list(locked).then(items=>{if(live&&current())list(items);},()=>{});
    return ()=>{live=false;};
  },[enabled,value.open,ready,page,owner,locked]);

  const files=withFiles&&!!state.items.length&&draft.current();
  const record=():Draft=>({id,at:Date.now(),text:value.text,source:value.source,page,money,
    ...(files&&{files:state.items.map(item=>item.displayName),intakeId:draft.draftId})});
  const privateLine=value.text.startsWith('/')||looksLikeBrowserSearchSecret(value.text);
  useEffect(()=>{
    if(!enabled||ready!==page||(!value.touched&&!files)||privateLine||money&&locked||!current()) return;
    if(files) retainForBack(draft);
    void drafts.save(record()).catch(()=>{});
  },[enabled,ready,page,id,value.touched,value.text,value.source,files,draft,state,money,locked,privateLine,owner]);

  const clear=()=>{
    if(!current())return;
    if(enabled&&!value.text.startsWith('/'))void drafts.forget(id).catch(()=>{});
    list(items=>items.filter(row=>row.id!==id));
    choose(crypto.randomUUID());
    if(files)setDraft(new Intake());
    update(blank);
  };
  const open=(row:Draft)=>{
    if(!enabled||!current()||row.money)return;
    const selected=withFiles&&filesFor(row);
    if(selected)setDraft(selected);
    choose(row.id);
    update({...blank,text:row.text,open:true,pulled:!!selected,source:'shared',touched:true});
  };
  const fault=()=>{if(current())done({title:'Couldn’t change this line.',fault:true});};
  const hold=(assistant:Draft['assistant'])=>{
    if(!assistant||!enabled||!current()||privateLine||money||!value.text.trim())return;
    const entry={...record(),assistant,kept:true};
    void drafts.save(entry).then(()=>{
      if(!current())return;
      list(items=>[entry,...items.filter(row=>row.id!==id)].slice(0,20));
      choose(crypto.randomUUID());
      update(blank);
      done({title:'Waiting for you to open it.'});
    },fault);
  };
  const remove=(row:Draft)=>{
    if(!enabled||!current())return;
    const files=filesFor(row);
    void drafts.forget(row.id).then(()=>{
      if(!current())return;
      list(items=>items.filter(item=>item.id!==row.id));
      update(blank);
      done({title:'Line removed',onGone:()=>{
        if(files&&!intakeMounted(files))forgetIntake(files);
      },onUndo:()=>{
        if(!current())return;
        void drafts.save(row).then(()=>{
          if(current())list(items=>[...items.filter(item=>item.id!==row.id),row].sort((a,b)=>b.at-a.at));
        },fault);
      }});
    },fault);
  };
  return {clear,open,hold,remove,rows:enabled?rows.filter(row=>row.id!==id&&!row.money):[]};
}
