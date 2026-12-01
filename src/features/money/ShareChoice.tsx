import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { authGeneration, onAccountChange } from '../../data/authBoundary';
import { setMoneyCaptureText } from '../../data/money/capture';
import { isFlagOn } from '../../flags';
import { MONEY_SHARE_RECEIVED, holdMoneyShare, holdSharedSources, takeMoneyShare } from '../../platform/share';
import { Button } from '../../ui/v7/components';
import { MoneyEmpty, MoneyLink, ShowAmounts, useMoneyPrivacy } from './components';
import { SelectField } from './forms';
import { setMoneyImportFile, type MoneyImportRoute } from './importFile';
import { inferMoneySharePurpose, type MoneySharePurpose } from './sharePurpose';

/** Sharing selects a purpose before any document contents are parsed or sent. */
export function MoneyShareChoice() {
  const [files, setFiles] = useState<File[]>([]);
  const [selected, setSelected] = useState(0);
  const [suggestion, setSuggestion] = useState<MoneySharePurpose>('unknown');
  const [ownerEpoch] = useState(authGeneration);
  const { hidden } = useMoneyPrivacy();
  const navigate = useNavigate();
  useEffect(() => {
    function receive() {
      if (authGeneration() !== ownerEpoch) return;
      const incoming = takeMoneyShare();
      if (incoming.length) setFiles(existing => [...existing, ...incoming].slice(0, 10));
    }
    const unsubscribe = onAccountChange(() => setFiles([]));
    window.addEventListener(MONEY_SHARE_RECEIVED, receive);
    receive();
    return () => {
      unsubscribe();
      window.removeEventListener(MONEY_SHARE_RECEIVED, receive);
    };
  }, [ownerEpoch]);
  const file = files[selected];
  useEffect(() => {
    const controller = new AbortController();
    setSuggestion(file ? inferMoneySharePurpose(file.name, file.type) : 'unknown');
    if (file && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name))) {
      void (async () => {
        const [{ readMoneyPdfFirstPage }, bytes] = await Promise.all([import('./pdfStatement'), file.arrayBuffer()]);
        if (controller.signal.aborted || authGeneration() !== ownerEpoch) return;
        const firstPage = await readMoneyPdfFirstPage(bytes, controller.signal);
        if (!controller.signal.aborted && authGeneration() === ownerEpoch) setSuggestion(inferMoneySharePurpose(file.name, file.type, firstPage));
      })().catch(() => undefined);
    }
    return () => controller.abort();
  }, [file, ownerEpoch]);
  if (!file || authGeneration() !== ownerEpoch) {
    return <MoneyEmpty title="No shared file waiting" action={<MoneyLink to="/money/import">Choose a statement</MoneyLink>}/>;
  }
  const study = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const picture = /^image\/(?:jpeg|png|webp)$/.test(file.type) || /\.(?:jpe?g|png|webp)$/i.test(file.name);
  const workbook = /\.(?:xls|xlsx)$/i.test(file.name) || /^application\/(?:vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet)$/.test(file.type);
  function choose(route: MoneyImportRoute | '/projects/new') {
    if (authGeneration() !== ownerEpoch) { setFiles([]); return; }
    const remaining = files.filter((_, index) => index !== selected);
    if (remaining.length) holdMoneyShare(remaining);
    if (route === '/projects/new') holdSharedSources([file]);
    else {
      setMoneyImportFile(file, route);
      if (route === '/money/ask') setMoneyCaptureText('Shared product', '/money/ask');
    }
    setFiles([]);
    setSelected(0);
    if (authGeneration() === ownerEpoch) navigate(route);
  }
  return <section className="money-stack">
    <h2 className="v7-subhead money-section-title">Where should this file go?</h2>
    <ShowAmounts>Show file names</ShowAmounts>
    {files.length > 1 ? <SelectField label="Shared file" value={selected} onChange={event => setSelected(Number(event.target.value))}>
      {files.map((item, index) => <option key={index} value={index}>{hidden ? `File ${index + 1}` : item.name}</option>)}
    </SelectField> : <p className="money-meta">{hidden ? 'Shared file' : file.name}</p>}
    {workbook && <p role="status">Export this spreadsheet as CSV, or share the bank’s selectable PDF. Money can review those formats directly.</p>}
    {!picture && !workbook && <><Button variant={suggestion === 'bank' ? 'primary' : 'secondary'} onClick={() => choose('/money/import')}>Bank or card statement{suggestion === 'bank' ? ' · suggested' : ''}</Button>
      {isFlagOn('moneyInvest') && <Button variant={suggestion === 'investment' ? 'primary' : 'secondary'} onClick={() => choose('/money/invest/import')}>Investment statement or tradebook{suggestion === 'investment' ? ' · suggested' : ''}</Button>}</>}
    {picture && <><Button variant="primary" onClick={() => choose('/money/receipt')}>Review receipt</Button>
      <Button onClick={() => choose('/money/ask')}>Should I buy this?</Button></>}
    {study && <Button variant={suggestion === 'study' ? 'primary' : 'secondary'} onClick={() => choose('/projects/new')}>Use as a study source{suggestion === 'study' ? ' · suggested' : ''}</Button>}
    <Button onClick={() => { setFiles([]); navigate('/money'); }}>Cancel</Button>
  </section>;
}
