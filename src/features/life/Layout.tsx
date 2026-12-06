import type {ReactNode} from 'react';
import {Link} from 'react-router';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {HubHeader} from '../../app/v7/PageHeaders';
import NotFoundV7 from '../../app/v7/NotFoundV7';
import {isFlagOn} from '../../flags';
import './web/life.css';

export type LifePage = 'activity' | 'mail' | 'money' | 'web' | 'memory';
const tabs: readonly {id: LifePage; label: string; path: string}[] = [
  {id: 'activity', label: 'Activity', path: '/life'},
  {id: 'mail', label: 'Mail', path: '/life/mail'},
  {id: 'money', label: 'Money', path: '/life/money'},
  {id: 'web', label: 'Web', path: '/life/web'},
  {id: 'memory', label: 'Memory', path: '/life/memory'},
];

export function LifePanel({page, label, children}: {page: LifePage; label: string; children: ReactNode}) {
  return <main id="main-content" className="v7-page">
    <HubHeader title={`Life · ${tabs.find(tab => tab.id === page)?.label}`}/>
    <section className="life-data-panel" aria-label={label}>
      <nav className="life-data-links" aria-label="Life pages">
        {tabs.map(tab => <Link key={tab.id} to={tab.id === 'money' && isFlagOn('money') ? '/money' : tab.path}
          aria-current={page === tab.id ? 'page' : undefined}>{tab.label}</Link>)}
      </nav>
      {children}
    </section>
  </main>;
}

export function LifeGate({children}: {children: ReactNode}) {
  useSurfaceBeta();
  if (isFlagOn('life')) return children;
  if (!isFlagOn('osNav')) return <NotFoundV7/>;
  return <main id="main-content" className="v7-page">
    <HubHeader title="Life"/>
    <section className="life-data-panel" aria-label="Life availability">
      <p>Life is turned off on this device.</p>
      <Link to="/settings?section=advanced">Open Beta settings</Link>
    </section>
  </main>;
}
