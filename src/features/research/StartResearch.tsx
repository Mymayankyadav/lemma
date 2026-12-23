import {useEffect, useRef, useState, type FormEvent} from 'react';
import {Link} from 'react-router';
import {Button} from '../../ui/v7/Controls';
import {enableConnectorResearch} from './api';
import {researchEnabled, researchHref} from './links';
import {researchChatHref, depthLabel, researchDepths, researchOrigins, type ResearchRunRow} from './model';

export function StartResearch({initialQuestion}: {initialQuestion: string}) {
  const [question, setQuestion] = useState(initialQuestion);
  const [depth, setDepth] = useState<ResearchRunRow['depth']>('standard');
  const [prefer, setPrefer] = useState('');
  const [avoid, setAvoid] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [handoff, setHandoff] = useState<{href: string; opened: boolean} | null>(null);
  const pending = useRef<{tab: Window | null} | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
    return () => {
      pending.current?.tab?.close();
      pending.current = null;
    };
  }, []);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const cleanQuestion = question.trim();
    if (!cleanQuestion || cleanQuestion.length > 1000) {
      setError('Enter a question of up to 1,000 characters.');
      return;
    }
    let href: string;
    try {
      const preferred = researchOrigins(prefer), avoided = researchOrigins(avoid);
      href = researchChatHref({question: cleanQuestion, depth, prefer: preferred, avoid: avoided});
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Check the sites and try again.');
      return;
    }
    // Open within the owner's click, before waiting for the account preference to save.
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    const request = {tab};
    pending.current = request;
    setError('');
    setBusy(true);
    try {
      await enableConnectorResearch();
      if (pending.current !== request || !researchEnabled()) {
        tab?.close();
        return;
      }
      let opened = false;
      if (tab && !tab.closed) {
        try { tab.location.replace(href); opened = true; }
        catch { tab.close(); }
      }
      setHandoff({href, opened});
    } catch (failure) {
      tab?.close();
      if (pending.current === request) setError(failure instanceof Error ? failure.message : 'Could not start Research. Try again.');
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return <section className="research-card" aria-labelledby="research-setup">
    <h2 id="research-setup" ref={heading} tabIndex={-1}>New research</h2>
    {handoff ? <div className="research-stack">
      <p role="status">Send the request in Claude. The run appears in Research when Claude starts it.</p>
      <div className="research-actions">
        {!handoff.opened && <a className="v7-button v7-primary" href={handoff.href} target="_blank" rel="noopener noreferrer">Open Claude</a>}
        <Link className="v7-button v7-secondary" to={researchHref()}>View runs</Link>
      </div>
    </div> : <form className="research-stack" onSubmit={event => void start(event)}>
      <p>Claude runs the research in your chat and saves the cited report in the Reader.</p>
      <label className="v7-field-group">Question
        <textarea className="v7-field" value={question} onChange={event => setQuestion(event.target.value)} maxLength={1000}
          rows={3} required disabled={busy}/>
      </label>
      <fieldset className="research-depths" disabled={busy}>
        <legend>Depth</legend>
        {Object.entries(researchDepths).map(([value, option]) => <label key={value}>
          <input type="radio" name="research-depth" value={value} checked={value === depth}
            onChange={() => setDepth(value as ResearchRunRow['depth'])}/>
          <span>{depthLabel(value as ResearchRunRow['depth'])}<small>{option.pages} pages · {option.minutes} min</small></span>
        </label>)}
      </fieldset>
      <details className="research-preferences">
        <summary>Site preferences</summary>
        <p id="research-sites-hint">Use website addresses separated by commas or new lines.</p>
        <label className="v7-field-group">Prefer
          <textarea className="v7-field" value={prefer} onChange={event => setPrefer(event.target.value)} rows={2} maxLength={5600}
            aria-describedby="research-sites-hint" disabled={busy}/>
        </label>
        <label className="v7-field-group">Avoid
          <textarea className="v7-field" value={avoid} onChange={event => setAvoid(event.target.value)} rows={2} maxLength={5600}
            aria-describedby="research-sites-hint" disabled={busy}/>
        </label>
      </details>
      {error && <p className="v7-error" role="alert">{error}</p>}
      <div className="research-actions">
        <Button type="submit" variant="primary" loading={busy}>Start in Claude</Button>
        <Link to={researchHref()}>Cancel</Link>
      </div>
    </form>}
  </section>;
}
