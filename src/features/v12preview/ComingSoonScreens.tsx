import {ChevronLeft, ChevronRight} from 'lucide-react';
import type {ReactNode} from 'react';
import {Link, Navigate, useNavigate, useParams} from 'react-router';
import {AppBar} from '../../ui/v8';
import {V12Art} from '../../ui/v12/Artwork';
import '../../ui/v12/body.css';
import {GOAL_SCREENS, MINDFUL_SCREENS, type Block, type PreviewScreen} from './screens';

function Fields({fields}: {fields: {label: string; value: string; kind?: 'input' | 'select'}[]}) {
  return <div className="v12-pv-pair">{fields.map(field => <Field key={field.label} block={{k: 'field', ...field}}/>)}</div>;
}

function Field({block}: {block: Extract<Block, {k: 'field'}>}) {
  const kind = block.kind ?? 'input';
  return <label className="v12-pv-field"><span>{block.label}</span>
    {kind === 'area' ? <textarea disabled placeholder={block.value} rows={3}/>
      : kind === 'select' ? <select disabled value="x"><option value="x">{block.value}</option></select>
      : <input disabled type={kind === 'date' ? 'text' : 'text'} defaultValue={kind === 'date' ? block.value : block.value}/>}
    {block.hint && <small>{block.hint}</small>}
  </label>;
}

function render(block: Block, index: number): ReactNode {
  switch (block.k) {
    case 'links': return <p key={index} className="v12-pv-links">
      {block.left && (block.to ? <Link to={block.to}><ChevronLeft aria-hidden="true"/>{block.left}</Link> : <span>{block.left}</span>)}
      {block.right && <Link to={block.rightTo ?? '/goals'}>{block.right}</Link>}
    </p>;
    case 'title': return <header key={index} className="v12-pv-title">
      <div>{block.eyebrow && <p className="v12-feature-eyebrow">{block.eyebrow}</p>}
        <h2 className="v12-display">{block.title}</h2>{block.line && <p className="v12-support">{block.line}</p>}</div>
      {block.right && <Link className="v12-pv-right" to={block.rightTo ?? '/goals'}>{block.right}</Link>}
    </header>;
    case 'p': return <p key={index} className={block.muted ? 'v12-support' : undefined}>{block.text}</p>;
    case 'h': return <h3 key={index} className="v12-h2">{block.text}</h3>;
    case 'art': return <V12Art key={index} scene={block.scene} size="empty"/>;
    case 'card': return <section key={index} className={`v12-card v12-pv-card${block.tone === 'soft' ? ' v12-soft' : ''}${block.tone === 'edge' ? ' v12-edge' : ''}`}>
      {block.title && <h3 className="v12-h2">{block.title}</h3>}{block.blocks.map(render)}</section>;
    case 'field': return <Field key={index} block={block}/>;
    case 'pair': return <Fields key={index} fields={block.fields}/>;
    case 'choices': return <fieldset key={index} className="v12-pv-choices" disabled>{block.label && <legend>{block.label}</legend>}
      <div className={`v12-pv-options${block.shape === 'chip' ? ' v12-pv-chips' : ''}`}>{block.options.map(option => {
        const on = block.selected.includes(option);
        return block.shape === 'chip'
          ? <button key={option} type="button" disabled aria-pressed={on} className="v12-pv-chip">{option}</button>
          : <label key={option} className="v12-pv-option" data-on={on || undefined}><input type="radio" disabled checked={on} readOnly/>{option}</label>;
      })}</div></fieldset>;
    case 'buttons': return <div key={index} className="v12-actions-row">{block.items.map(item =>
      <button key={item.label} type="button" disabled className={`v12-btn ${item.primary ? 'v12-primary' : 'v12-secondary'}`}>{item.label}</button>)}</div>;
    case 'actions': return <div key={index} className="v12-actions-row v12-pair">{block.items.map((item, at) =>
      <button key={item} type="button" disabled className={`v12-btn ${at === 0 ? 'v12-primary' : 'v12-secondary'}`}>{item}</button>)}</div>;
    case 'kv': return <dl key={index} className="v12-pv-kv">{block.rows.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>;
    case 'entries': return <ul key={index} className="v12-plain v12-pv-entries">{block.rows.map(row => <li key={row.value + row.line}>
      <strong>{row.value}</strong><span className="v12-support">{row.line}</span>
      <span className="v12-pv-entry-actions"><button type="button" className="v12-link-button" disabled>Correct</button><button type="button" className="v12-link-button" disabled>Exclude</button></span></li>)}</ul>;
    case 'timeline': return <ol key={index} className="v12-plain v12-pv-timeline">{block.rows.map(row => <li key={row.time}>
      <code>{row.time}</code><div><strong>{row.head}</strong><p>{row.text}</p><p className="v12-support">{row.quiet}</p></div></li>)}</ol>;
    case 'milestones': return <ul key={index} className="v12-plain v12-pv-milestones">{block.rows.map(row => <li key={row.title} data-earned={row.earned || undefined}>
      <span className="v12-meta">{row.state}</span><h3 className="v12-display">{row.title}</h3><p className="v12-support">{row.line}</p></li>)}</ul>;
    case 'player': return <div key={index} className="v12-pv-player"><p><strong className="v12-display">{block.time}</strong> <span className="v12-support">{block.of}</span></p>
      <progress value={0} max={60} aria-label="Practice progress"/></div>;
    case 'rows': return <ul key={index} className="v12-rows">{block.rows.map(row => <li key={row.title}><span className="v12-row"><span className="v12-row-copy">
      <span className="v12-row-title">{row.title}</span><span className="v12-row-sub">{row.line}</span></span><span className="v12-row-end"><ChevronRight/></span></span></li>)}</ul>;
    case 'quote': return <section key={index} className="v12-card v12-pv-card"><p className="v12-feature-eyebrow">{block.eyebrow}</p><p className="v12-display v12-pv-quote">{block.text}</p></section>;
  }
}

function Screen({screen, parent}: {screen: PreviewScreen; parent: string}) {
  const navigate = useNavigate();
  const focus = screen.bar.tier === 'focus';
  return <main id="main-content" className="v7-page v12-coming-soon-page" aria-label={screen.bar.title}>
    <AppBar tier={screen.bar.tier ?? 'detail'} title={screen.bar.title} eyebrow={screen.bar.sub}
      {...(focus ? {onClose: () => { void navigate(screen.bar.back); }} : {onBack: () => { void navigate(screen.bar.back); }})}/>
    <div className="v12-body v12-pv-body">
      <p className="v12-coming-soon" role="status"><span className="v12-pill v12-accent">Coming soon</span>
        {parent} is a preview. Nothing here is saved yet.</p>
      {screen.blocks.map(render)}
    </div>
  </main>;
}

/** V12 · VP21: /goals/:screen. An unknown name goes back to the overview, never to a missing page. */
export function ComingSoonGoalScreen() {
  const {screen = ''} = useParams();
  const found = GOAL_SCREENS[screen];
  return found ? <Screen screen={found} parent="Goals and habits"/> : <Navigate to="/goals" replace/>;
}

/** V12 · VP22: /mindful/:screen. */
export function ComingSoonMindfulScreen() {
  const {screen = ''} = useParams();
  const found = MINDFUL_SCREENS[screen];
  return found ? <Screen screen={found} parent="Mindful practice"/> : <Navigate to="/mindful" replace/>;
}
