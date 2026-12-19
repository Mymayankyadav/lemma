import {Link,useNavigate} from 'react-router';
import type {ReactNode} from 'react';
import {V12Bar,BarSlot} from '../../ui/v12/AppBar';
import {v12On} from '../../ui/v12/flag';
import '../../features/study-hub/study-hub.css';
import {useHome} from '../../data/hooks';
import {readerEnabled} from '../../features/reader/library/entry';

type StudyPage = 'review' | 'paths' | 'cards' | 'atlas' | 'practice' | 'library';
const destinations: readonly {id: Exclude<StudyPage, 'library'>; path: string; label: string}[] = [
  {id: 'review', path: '/review', label: 'Review'},
  {id: 'paths', path: '/projects', label: 'Paths'},
  {id: 'cards', path: '/cards', label: 'Cards'},
  {id: 'atlas', path: '/atlas', label: 'Atlas'},
  {id: 'practice', path: '/practice', label: 'Practice'},
];

export function StudyTabs({current}: {current: StudyPage}) {
  const due = useHome().data?.due ?? 0;
  if(v12On())return null;
  return <nav className="v7-hub-tabs" aria-label="Study sections">
    {destinations.map(({id, path, label}) => <Link key={id} to={path} aria-current={current === id ? 'page' : undefined}
      aria-label={label} aria-description={id === 'review' && due > 0 ? `${due} cards due` : undefined}>
      {label}{id === 'review' && due > 0 && <small aria-hidden="true"> {due > 99 ? '99+' : due}</small>}
    </Link>)}
    {readerEnabled() && <Link to="/read" aria-current={current === 'library' ? 'page' : undefined}>Library</Link>}
  </nav>;
}

/** A section is a page, not a tab. Direct entry can always return to Study. */
export function StudySectionHeader({title,actions=[],children}:{title:string;actions?:readonly ReactNode[];children?:ReactNode}){
 const navigate=useNavigate();
 return <>
  <V12Bar tier="detail" title={title} sub="Study" onBack={()=>navigate('/study')} trailing={actions}/>
  {children}
 </>;
}
export function StudySearchButton({onClick,label='Search'}:{onClick?:()=>void;label?:string}){
 return <BarSlot icon="search" label={label} onClick={onClick??(event=>window.dispatchEvent(new CustomEvent('v7:search',{detail:event.currentTarget})))}/>;
}
