import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { onAccountChange } from '../../data/authBoundary';
import { holdSharedSources, takeMoneyShare } from '../../platform/share';
import { Button } from '../../ui/v7/components';
import { MoneyEmpty, MoneyLink } from './components';
import { setMoneyImportFile } from './importFile';

/** A PDF can be a study source or a statement. No destination is inferred from its contents. */
export function MoneyShareChoice() {
  const [files, setFiles] = useState(takeMoneyShare), [selected, setSelected] = useState(0);
  const navigate = useNavigate();
  useEffect(() => onAccountChange(() => setFiles([])), []);
  if (!files.length) return <MoneyEmpty title="No shared file waiting" action={<MoneyLink to="/money/import">Choose a statement</MoneyLink>}/>;
  const file = files[selected], study = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  return <section className="money-stack">
    <h2 className="money-title">Where should this file go?</h2>
    <p>Choose Money for a bank statement. Choose Library for a PDF you want to study.</p>
    {files.length > 1 ? <label>Shared file<select value={selected} onChange={event => setSelected(Number(event.target.value))}>
      {files.map((item, index) => <option key={index} value={index}>{item.name}</option>)}
    </select></label> : <p className="money-meta">{file.name}</p>}
    <Button variant="primary" onClick={() => { setMoneyImportFile(file); setFiles([]); navigate('/money/import'); }}>Import to Money</Button>
    {study && <Button onClick={() => { holdSharedSources([file]); setFiles([]); navigate('/projects/new'); }}>Use as a study source</Button>}
    <Button onClick={() => { setFiles([]); navigate('/money'); }}>Cancel</Button>
  </section>;
}
