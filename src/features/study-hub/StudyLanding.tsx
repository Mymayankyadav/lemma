import {useSyncExternalStore} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Link,Navigate} from 'react-router';
import {BookOpen,ChevronRight,Layers,Map,Library,Route,Repeat} from 'lucide-react';
import {HubHeader} from '../../app/v7/PageHeaders';
import {useHome,useProjects,useAtlas} from '../../data/hooks';
import {authGeneration,authOwner,onAccountChange} from '../../data/authBoundary';
import {getMode} from '../../data/mode';
import {v12On} from '../../ui/v12/flag';
import {useReviewEstimate} from '../review/v6/estimate';
import {readerEnabled} from '../reader/library/entry';
import {libraryKey} from '../reader/library/claudePreparation';
import {libraryBooks} from '../reader/library/model';
import './study-hub.css';

function Landing(){
 const home=useHome(),projects=useProjects(),atlas=useAtlas();
 const due=home.data?.due,minutes=useReviewEstimate(due??0,due!==undefined);
 const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
 const owner=authOwner(),mode=getMode(),reader=readerEnabled();
 const library=useQuery({queryKey:[...libraryKey,mode,owner,generation],queryFn:async()=> (await import('../reader/library/data')).loadLibrary(),enabled:reader,staleTime:15000});
 const paths=projects.data?.filter(project=>!project.system).length;
 const cards=projects.data?.reduce((sum,project)=>sum+project.cardsCount,0);
 const books=library.data?libraryBooks(library.data).books.length:undefined;
 const rows=[
  {label:'Paths',to:'/projects',count:paths,icon:Route},
  {label:'Cards',to:'/cards',count:cards,icon:Layers},
  {label:'Atlas',to:'/atlas',count:atlas.data?.concepts.length,icon:Map},
  ...(reader?[{label:'Library',to:'/read',count:books,icon:Library}]:[]),
 ];
 const countText=(count:number|undefined)=>count===undefined?'—':count.toLocaleString();
 return <main id="main-content" className="v7-page study-hub" aria-label="Study">
  <HubHeader title="Study"/>
  <section className="study-review-card" aria-label="Review">
   <h2><BookOpen aria-hidden="true"/> Review</h2>
   <p className="study-review-count">{countText(due)} <span>cards due</span></p>
   <p>{minutes===null||due===undefined?'Estimating time…':minutes+' min'}</p>
   <Link className="v7-button v7-primary" to="/review">Begin review</Link>
  </section>
  <Link className="study-hub-row" to="/practice"><Repeat aria-hidden="true"/><span>Practice</span><ChevronRight aria-hidden="true"/></Link>
  <section aria-labelledby="study-browse"><h2 id="study-browse" className="v7-eyebrow">Browse</h2>
   <ul className="study-hub-list">{rows.map(({label,to,count,icon:Icon})=><li key={to}><Link to={to} className="study-hub-row"><Icon aria-hidden="true"/><span>{label}</span><small aria-label={count===undefined?'Count unavailable':undefined}>{countText(count)}</small><ChevronRight aria-hidden="true"/></Link></li>)}</ul>
  </section>
 </main>;
}
export default function StudyLanding(){return v12On()?<Landing/>:<Navigate to="/review" replace/>;}
