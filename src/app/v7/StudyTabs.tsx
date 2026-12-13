import {Link} from 'react-router';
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
  return <nav className="v7-hub-tabs" aria-label="Study sections">
    {destinations.map(({id, path, label}) => <Link key={id} to={path} aria-current={current === id ? 'page' : undefined}
      aria-label={label} aria-description={id === 'review' && due > 0 ? `${due} cards due` : undefined}>
      {label}{id === 'review' && due > 0 && <small aria-hidden="true"> {due > 99 ? '99+' : due}</small>}
    </Link>)}
    {readerEnabled() && <Link to="/read" aria-current={current === 'library' ? 'page' : undefined}>Library</Link>}
  </nav>;
}
