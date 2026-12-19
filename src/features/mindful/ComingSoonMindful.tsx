import {ChevronRight} from 'lucide-react';
import {Link, useNavigate} from 'react-router';
import {AppBar} from '../../ui/v8';
import '../../ui/v12/body.css';

const practices = [
  {title: 'Room tone', line: '2 min · Sound or sight'},
  {title: 'Between tasks', line: '3 min · Contact or sight'},
  {title: 'An ordinary object', line: '5 min · Sight or touch'},
];

/** V12 · VP22 (Q16): Mindful practice, drawn as the frame v92-mindful-library shows it, but not built yet: a preview
 *  with no data and no writes. Every control is shown and disabled; the page says it is coming soon. */
export default function ComingSoonMindful() {
  const navigate = useNavigate();
  return <main id="main-content" className="v7-page v12-coming-soon-page" aria-label="Mindful practice">
    <AppBar tier="detail" title="Mindful practice" eyebrow="Life" onBack={() => { void navigate('/life'); }}/>
    <div className="v12-body">
      <p className="v12-support v12-coming-soon-intro">Choose a quiet moment that fits your day.</p>
      <p className="v12-coming-soon" role="status"><span className="v12-pill v12-accent">Coming soon</span>
        Mindful practice is a preview. Nothing here is saved yet.</p>
      <section className="v12-card v12-feature" aria-labelledby="mindful-feature-title">
        <p className="v12-feature-eyebrow">1 minute · Touch or sight</p>
        <h2 id="mindful-feature-title" className="v12-display v12-feature-title">At your desk</h2>
        <p className="v12-support">Arrive at the desk before opening the next thing.</p>
        <div className="v12-actions-row"><Link className="v12-btn v12-primary" to="/mindful/setup">Open practice</Link></div>
      </section>
      <section className="v12-section" aria-labelledby="mindful-more-title">
        <h2 id="mindful-more-title" className="v12-section-title">More practices</h2>
        <ul className="v12-rows">{practices.map(practice => <li key={practice.title}>
          <Link className="v12-row" to="/mindful/setup">
            <span className="v12-row-copy"><span className="v12-row-title">{practice.title}</span><span className="v12-row-sub">{practice.line}</span></span>
            <span className="v12-row-end" aria-hidden="true"><ChevronRight/></span>
          </Link></li>)}</ul>
      </section>
      <Link className="v12-link-button v12-coming-soon-more" to="/mindful/history">Practice history<ChevronRight aria-hidden="true"/></Link>
    </div>
  </main>;
}
