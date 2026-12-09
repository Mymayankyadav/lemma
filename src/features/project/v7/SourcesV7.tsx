import {useState} from 'react';
import {FileText} from 'lucide-react';
import {isFlagOn} from '../../../flags';
import {Link,useSearchParams} from 'react-router';
import {createLazyModule} from '../../../app/lazyModule';
import LazyOverlay from '../../../app/v7/LazyOverlay';
import {useSourcePage,useSourceTranscriptionStats} from '../../../data/hooks';
import {getMode} from '../../../data/mode';
import type {Source} from '../../../data/types';
import {Button,Sheet} from '../../../ui/v7/components';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {handoffLayer} from '../../../ui/v7/layers';
import {SourceTranscriptionView} from '../SourceTranscriptionView';
import {demoStudyRecordId,hasPendingSourcePdf,withoutDemoTranscription} from '../sourcePreparation';
import {libraryBookHref,readerEnabled} from '../../reader/library/entry';

const managerModule=createLazyModule(()=>import('../SourcesPanel'));
const sourcesManager={read:()=>managerModule.read().then(module=>({default:module.V7SourcesManager}))};

export default function SourcesV7({projectId,pathSlug,sources,focusSourceId}: {projectId:string;pathSlug:string;sources:Source[];focusSourceId?:string|null}) {
  const stats=useSourceTranscriptionStats(projectId);
  const v8=isFlagOn('v8Look');
  const hasDemoStudyRecord=v8&&getMode()==='demo'&&sources.some(item=>item.id===demoStudyRecordId);
  const studyRecord=useSourcePage(hasDemoStudyRecord?demoStudyRecordId:'',1);
  const [params,setParams]=useSearchParams();
  const [selected,setSelected]=useState<string|null>(null);
  const [manageSource,setManageSource]=useState<string|null>();
  const [readerDirty,setReaderDirty]=useState(false);
  const [search,setSearch]=useState('');
  const searchable=v8&&sources.length>6;
  const term=searchable?search.trim().toLocaleLowerCase():'';
  const visible=sources.filter(item=>!term||[item.title,item.short,item.filename].some(value=>value?.toLocaleLowerCase().includes(term)));
  const source=sources.find(item=>item.id===(focusSourceId??selected));
  const followsUrl=!!source&&source.id===focusSourceId;
  const historyEntry=followsUrl&&typeof window!=='undefined'&&window.history.state?.idx>0;
  function closeReader(){
    setSelected(null);setReaderDirty(false);
    if(followsUrl){
      const next=new URLSearchParams(params);
      next.delete('source');
      setParams(next,{replace:true});
    }
  }
  function manageCurrentSource(){
    if(!source)return;
    if(v8&&manageSource!==undefined){closeReader();return;}
    if(readerDirty){setManageSource(source.id);return;}
    handoffLayer(()=>{setManageSource(source.id);closeReader();});
  }
  return <>
    {!sources.length?<EmptyMoment title="No sources yet" action={{label:'Add source',onClick:()=>setManageSource(null)}}/>:
      <section aria-label="Sources" className="v7-path-source-list">
        {searchable&&<input type="search" className="v7-field v8-list-search" aria-label="Search sources" placeholder="Search sources"
          value={search} onChange={event=>setSearch(event.currentTarget.value)}/>}
        {visible.length?<ul>{visible.map(item=>{
          const stored=stats.data?.find(row=>row.sourceId===item.id);
          const summary=hasDemoStudyRecord&&item.id===demoStudyRecordId
            ?studyRecord.isPending?undefined:withoutDemoTranscription(stored,studyRecord.data):stored;
          const pageCount=v8&&hasPendingSourcePdf(item)?null:item.pageCount;
          const progress=summary&&pageCount!=null?`${summary.transcribed} of ${pageCount} pages transcribed`
            :summary&&summary.transcribed>0?`${summary.transcribed} pages transcribed`
            :pageCount!=null?`${pageCount} pages`:null;
          const needsCheck=summary?.needsCheck??0;
          const status=needsCheck>0?<span className="v7-meta-chip">{needsCheck} to check</span>
            :item.planCheckedAt===null?<span className="v7-meta-chip">To check</span>:null;
          return <li key={item.id}>
            <FileText aria-hidden="true" size={18}/>
            <button type="button" onClick={()=>setSelected(item.id)}><strong>{item.short||item.title}</strong>
              {progress&&<small>{progress}</small>}</button>
            {readerEnabled()?<div className="flex flex-wrap items-center justify-end gap-2">
              {status}<Link className="v7-button v7-ghost v7-small min-h-11" to={libraryBookHref(item.id)} aria-label={'Read '+item.title}>Read</Link>
            </div>:status}
          </li>;
        })}</ul>:<EmptyMoment title="No matching sources" action={{label:'Clear search',onClick:()=>setSearch('')}}/>}
        <Button small onClick={()=>setManageSource(null)}>Manage sources</Button>
      </section>}
    {manageSource!==undefined&&<LazyOverlay title="Manage sources" onClose={()=>setManageSource(undefined)}
      full={v8} className={v8?'v8-source-manager-sheet':undefined} source={sourcesManager}
      bodyProps={{projectId,pathSlug,sources,focusSourceId:manageSource,onRemoved:()=>setManageSource(undefined),
        onOpenSource:item=>setSelected(item.id)}}/>}
    {source&&<Sheet key={source.id} open title={v8?'Source reader':source.title} focusTitle historyEntry={historyEntry}
        full={v8} className={v8?'v8-source-reader-sheet':undefined} dirty={readerDirty} onClose={closeReader}>
        {!v8&&<p className="v7-meta">{source.short}{source.pageCount!=null?' · '+source.pageCount+' pages':''}</p>}
        <SourceTranscriptionView source={source} stat={stats.data?.find(row=>row.sourceId===source.id)} initiallyOpen v7 onDirtyChange={setReaderDirty}
          v8={v8?{path:pathSlug,onManage:manageCurrentSource}:undefined}/>
        {!v8&&<Button small onClick={manageCurrentSource}>Manage this source</Button>}
    </Sheet>}
  </>;
}
