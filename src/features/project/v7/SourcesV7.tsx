import {useState} from 'react';
import {FileText} from 'lucide-react';
import {isFlagOn} from '../../../flags';
import {Link,useSearchParams} from 'react-router';
import {createLazyModule} from '../../../app/lazyModule';
import LazyOverlay from '../../../app/v7/LazyOverlay';
import {useSourceTranscriptionStats} from '../../../data/hooks';
import type {Source} from '../../../data/types';
import {Button,Sheet} from '../../../ui/v7/components';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {handoffLayer} from '../../../ui/v7/layers';
import {SourceTranscriptionView} from '../SourceTranscriptionView';
import {libraryBookHref,readerEnabled} from '../../reader/library/entry';

const managerModule=createLazyModule(()=>import('../SourcesPanel'));
const sourcesManager={read:()=>managerModule.read().then(module=>({default:module.V7SourcesManager}))};

export default function SourcesV7({projectId,pathSlug,sources,focusSourceId}: {projectId:string;pathSlug:string;sources:Source[];focusSourceId?:string|null}) {
  const stats=useSourceTranscriptionStats(projectId);
  const v8=isFlagOn('v8Look');
  const [params,setParams]=useSearchParams();
  const [selected,setSelected]=useState<string|null>(null);
  const [manageSource,setManageSource]=useState<string|null>();
  const [readerFromManager,setReaderFromManager]=useState(false);
  const [readerDirty,setReaderDirty]=useState(false);
  const [search,setSearch]=useState('');
  const searchable=v8&&sources.length>6;
  const term=searchable?search.trim().toLocaleLowerCase():'';
  const visible=sources.filter(item=>!term||[item.title,item.short,item.filename].some(value=>value?.toLocaleLowerCase().includes(term)));
  const source=sources.find(item=>item.id===(focusSourceId??selected));
  const followsUrl=!!source&&source.id===focusSourceId;
  const historyEntry=followsUrl&&typeof window!=='undefined'&&window.history.state?.idx>0;
  function clearReader(){
    setSelected(null);setReaderDirty(false);setReaderFromManager(false);
    if(followsUrl){
      const next=new URLSearchParams(params);
      next.delete('source');
      setParams(next,{replace:true});
    }
  }
  function closeReader(){
    if(readerFromManager&&source)handoffLayer(()=>{setManageSource(source.id);clearReader();});
    else clearReader();
  }
  function openManagedSource(item:Source){
    handoffLayer(()=>{setManageSource(undefined);setReaderFromManager(true);setSelected(item.id);});
  }
  function manageCurrentSource(){
    if(!source)return;
    if(readerDirty){setManageSource(source.id);return;}
    handoffLayer(()=>{setManageSource(source.id);clearReader();});
  }
  return <>
    {!sources.length?<EmptyMoment title="No sources yet" action={{label:'Add source',onClick:()=>setManageSource(null)}}/>:
      <section aria-label="Sources" className="v7-path-source-list">
        {searchable&&<input type="search" className="v7-field v8-list-search" aria-label="Search sources" placeholder="Search sources"
          value={search} onChange={event=>setSearch(event.currentTarget.value)}/>}
        {visible.length?<ul>{visible.map(item=>{
          const summary=stats.data?.find(row=>row.sourceId===item.id);
          const progress=summary&&item.pageCount!=null?`${summary.transcribed} of ${item.pageCount} pages transcribed`
            :summary&&summary.transcribed>0?`${summary.transcribed} pages transcribed`
            :item.pageCount!=null?`${item.pageCount} pages`:null;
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
    {source&&<Sheet key={source.id} open title={v8?'Source reader':source.title} focusTitle historyEntry={historyEntry}
        full={v8} className={v8?'v8-source-reader-sheet':undefined} dirty={readerDirty} onClose={closeReader}>
        {!v8&&<p className="v7-meta">{source.short}{source.pageCount!=null?' · '+source.pageCount+' pages':''}</p>}
        <SourceTranscriptionView source={source} stat={stats.data?.find(row=>row.sourceId===source.id)} initiallyOpen v7 onDirtyChange={setReaderDirty}
          v8={v8?{path:pathSlug,onManage:manageCurrentSource}:undefined}/>
        {!v8&&<Button small onClick={manageCurrentSource}>Manage this source</Button>}
    </Sheet>}
    {manageSource!==undefined&&<LazyOverlay title="Manage sources" onClose={()=>setManageSource(undefined)}
      full={v8} className={v8?'v8-source-manager-sheet':undefined} source={sourcesManager}
      bodyProps={{projectId,pathSlug,sources,focusSourceId:manageSource,onRemoved:()=>setManageSource(undefined),onOpenSource:openManagedSource}}/>}
  </>;
}
