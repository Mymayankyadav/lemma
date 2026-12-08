import {Activity, BookOpen, CalendarDays, ChartColumn, ChevronRight, ListTodo, NotebookPen, Search, Settings, ShieldCheck, type LucideIcon} from 'lucide-react';
import {Link} from 'react-router';
import NotFoundV7 from '../../app/v7/NotFoundV7';
import {openSearch} from '../../app/v7/PageHeaders';
import {useOsNavigation} from '../../app/v7/osNavPreference';
import {AppBar, Banner, ListRow} from '../../ui/v8';
import {attentionText, useNavigationAttention} from './navigationAttention';
import './more.css';

const destinations: readonly {
  to: string;
  label: string;
  subtitle: string;
  Icon: LucideIcon;
  attention?: 'life' | 'security';
}[] = [
  {to: '/life', label: 'Life', subtitle: 'Activity, mail and connected sources', Icon: Activity, attention: 'life'},
  {to: '/insights', label: 'Progress', subtitle: 'Review your learning activity', Icon: ChartColumn},
  {to: '/calendar', label: 'Calendar', subtitle: 'See your day and upcoming blocks', Icon: CalendarDays},
  {to: '/read', label: 'Reader', subtitle: 'Continue reading your books and papers', Icon: BookOpen},
  {to: '/tasks', label: 'Tasks', subtitle: 'Pick up your next action', Icon: ListTodo},
  {to: '/pad', label: 'Notebook', subtitle: 'Open notes saved on this device', Icon: NotebookPen},
  {to: '/settings?section=security', label: 'Security', subtitle: 'AI access, site rules and activity', Icon: ShieldCheck, attention: 'security'},
  {to: '/settings', label: 'Settings', subtitle: 'Manage your Lemma workspace', Icon: Settings},
];

function MoreDestinations() {
  const counts = useNavigationAttention();
  return <main id="main-content" className="v7-page workspace-more">
    <AppBar title="More" actions={[{label: 'Search', icon: <Search/>, onClick: openSearch}]}/>
    {counts.failed && <Banner kind="error" title="Could not refresh attention counts" onRetry={counts.retry}/>}
    <nav className="workspace-more-list" aria-label="More destinations">
      {destinations.map(({to, label, subtitle, Icon, attention}) => {
        const count = attention ? counts[attention] : 0;
        return <Link key={to} to={to} className="workspace-more-link" aria-label={label}
          aria-description={count > 0 ? attentionText(count) : undefined}>
          <ListRow title={label} subtitle={subtitle} leading={<Icon size={18}/>} value={
            <span className="workspace-more-value" aria-hidden="true">
              {count > 0 && <span className="workspace-more-count"><span className="workspace-more-dot"/>{count}</span>}
              <ChevronRight size={16}/>
            </span>
          }/>
        </Link>;
      })}
    </nav>
  </main>;
}

export default function More() {
  return useOsNavigation() === 'B' ? <MoreDestinations/> : <NotFoundV7/>;
}
