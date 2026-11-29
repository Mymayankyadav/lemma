import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { authGeneration, onAccountChange } from '../../data/authBoundary';
import { holdMoneyShare, holdSharedSources, takeMoneyShare } from '../../platform/share';
import { Button } from '../../ui/v7/components';
import { MoneyEmpty, MoneyLink, PrivateText } from './components';
import { setMoneyImportFile } from './importFile';

/** Sharing selects a purpose before any document contents are parsed or sent. */
export function MoneyShareChoice() {
  const [files, setFiles] = useState(takeMoneyShare), [selected, setSelected] = useState(0);
  const [ownerEpoch] = useState(authGeneration);
  const navigate = useNavigate();
  useEffect(() => onAccountChange(() => setFiles([])), []);
  if (!files.length) return <MoneyEmpty title="No shared file waiting" action={<MoneyLink to="/money/import">Choose a statement</MoneyLink>}/>;
  const file = files[selected], study = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const picture = /^image\/(?:jpeg|png|webp)$/.test(file.type) || /\.(?:jpe?g|png|webp)$/i.test(file.name);
  function choose(route: string) {
    if (authGeneration() !== ownerEpoch) { setFiles([]); return; }
    setMoneyImportFile(file);
    const remaining = files.filter((_, index) => index !== selected);
    // The remaining files stay in the one-shot owner-cleared inbox for the next visit.
    if (remaining.length) holdMoneyShare(remaining);
    setFiles([]); navigate(route);
  }
  return <section className="money-stack">
    <h2 className="money-title">Where should this file go?</h2>
    <p>Choose the kind of record you want to add.</p>
    {files.length > 1 ? <label>Shared file<select value={selected} onChange={event => setSelected(Number(event.target.value))}>
      {files.map((item, index) => <option key={index} value={index}>{item.name}</option>)}
    </select></label> : <p className="money-meta"><PrivateText>{file.name}</PrivateText></p>}
    {!picture && <><Button variant="primary" onClick={() => choose('/money/import')}>Bank or card statement</Button>
      <Button onClick={() => choose('/money/invest/import')}>Investment statement or tradebook</Button></>}
    {picture && <Button variant="primary" onClick={() => choose('/money/receipt')}>Review receipt</Button>}
    {study && <Button onClick={() => { if (authGeneration() === ownerEpoch) { holdSharedSources([file]); setFiles([]); navigate('/projects/new'); } }}>Use as a study source</Button>}
    <Button onClick={() => { setFiles([]); navigate('/money'); }}>Cancel</Button>
  </section>;
}
