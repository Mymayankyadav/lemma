import {Link,useLocation} from 'react-router';
import {Compass,House,Search} from 'lucide-react';
import {DetailHeader,HubHeader} from './PageHeaders';
import '../../ui/v7/empty-moment.css';
import {SCENE_FOR, V12Art} from '../../ui/v12/Artwork';
import {v12On} from '../../ui/v12/flag';

/**
 * V32 (v7 UX audit r3): an address Lemma does not know (an old link, something deleted) used to show Today without a
 * word. It now says so, in the notebook's voice, with the two ways on: Search and Today.
 */
export default function NotFoundV7(){
 const location=useLocation();
 // V12 (frame not-found): "Page not found" with Back; a "Workspace" kicker, then one card: the scene, a compass tile,
 // the heading, the reason, and Go to Today beside Search.
 if(v12On())return <main id="main-content" className="v7-page v7-not-found" aria-label="Page not found">
  <DetailHeader title="Page not found" back="/" parent={null}/>
  <div className="v12-body">
   <p className="v12-kicker">Workspace</p>
   <section className="v12-card v12-empty" aria-labelledby="not-found-title">
    <V12Art scene={SCENE_FOR.notFound} size="empty"/>
    <span className="v12-icon-tile" aria-hidden="true"><Compass/></span>
    <h2 id="not-found-title" className="v12-h2">This page isn’t in the notebook</h2>
    <p className="v12-support">The link may be old or the record may have been removed. <span className="v7-sr-only">{location.pathname}</span></p>
    <div className="v12-actions-row v12-pair">
     <Link className="v12-btn v12-primary" to="/"><House aria-hidden="true"/><span>Go to Today</span></Link>
     <button type="button" className="v12-btn v12-secondary" aria-label="Search workspace" onClick={()=>window.dispatchEvent(new CustomEvent('v7:search'))}><Search aria-hidden="true"/><span>Search</span></button>
    </div>
   </section>
  </div>
 </main>;
 return <main id="main-content" className="v7-page v7-not-found" aria-label="Page not found">
  <HubHeader title="Page not found"/>
  <section className="v7-card v7-not-found-card">
   <p className="v7-empty-title">This page isn't in the notebook.</p>
   <p className="v7-meta">The link may be old, or what it pointed to was deleted. <span className="v7-not-found-path">{location.pathname}</span></p>
   <div className="v7-not-found-actions">
    <button type="button" className="v7-button v7-secondary" onClick={()=>window.dispatchEvent(new CustomEvent('v7:search'))}><Search aria-hidden="true"/><span>Search</span></button>
    <Link className="v7-button v7-primary" to="/"><span>Go to Today</span></Link>
   </div>
  </section>
 </main>;
}
