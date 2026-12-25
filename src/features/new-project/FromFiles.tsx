import {useRef, useSyncExternalStore, type ComponentProps} from 'react';
import {FileText, Info, Plus, Trash2} from 'lucide-react';
import {OverlayFrame} from '../../app/v7/LazyOverlay';
import {Button, Field, IconButton} from '../../ui/v7/Controls';
import {useOnline} from '../../ui/v7/savedCopy';
import {PathTransfer, pathNameError} from './pathTransfer';
import {bytes} from './useNewPath';
import './from-files.css';

export function AddSources({disabled, onFiles}: Pick<ComponentProps<'button'>, 'disabled'> & {onFiles: (files: File[]) => void}) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} hidden type="file" multiple accept=".pdf,application/pdf,.tex,.latex,.ltx,application/x-tex,text/x-tex,.md,.markdown,text/markdown"
      onChange={event => { onFiles(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ''; }}/>
    <button type="button" className="v7-newpath-drop" disabled={disabled} onClick={() => input.current?.click()}>
      <Plus aria-hidden="true"/><span>Add a PDF, .tex or .md · 50 MB each</span></button>
  </>;
}

export function FromFiles({transfer, port, onAdd}: {
  transfer: PathTransfer; port: Parameters<PathTransfer['submit']>[0]; onAdd: (files: File[]) => void;
}) {
  const {selection} = transfer;
  const {name, rows, path, busy, checking, error} = useSyncExternalStore(transfer.subscribe, transfer.snapshot);
  const online = useOnline();
  const editable = transfer.editable();
  const nameError = pathNameError(name) ?? error;
  const empty = !rows.some(row => row.state !== 'excluded');
  const canCreate = online && !busy && !empty && !pathNameError(name);
  const back = () => { if (!busy) selection.back(); };
  return <OverlayFrame title="New path" eyebrow="Study · From files" footer={<>
    <Button size="large" onClick={back} disabled={busy}>Back</Button>
    {path
      ? <Button size="large" variant="primary" onClick={() => { if (selection.current()) selection.open(path); }}>Open path</Button>
      : <Button size="large" variant="primary" disabled={!canCreate} loading={busy} onClick={() => void transfer.submit(port)}>
          {checking ? 'Check path' : busy ? 'Creating…' : 'Create path'}
        </Button>}
  </>}>
    <section className="v7-newpath study-from-files" aria-label="Study · From files" onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); if (editable) onAdd(Array.from(event.dataTransfer.files)); }}>
      {!online && <p role="status">Offline. Your selection is still here. Reconnect to add sources.</p>}
      <Field label="Path name" autoFocus onFocus={event => event.currentTarget.select()} autoComplete="off"
        value={name} onChange={event => transfer.rename(event.currentTarget.value)} maxLength={100}
        disabled={!editable} error={nameError}/>
      {checking && <p role="status">{busy ? 'Checking whether it saved…' : 'Could not confirm the path. Check again before adding sources.'}</p>}
      <h3>Sources</h3>
      {editable && <AddSources onFiles={onAdd}/>}
      {empty && <p role="status">Choose at least one supported source.</p>}
      <ul className="v7-newpath-files" aria-label="Sources">
        {rows.map((row, index) => row.state === 'excluded' ? null : <li key={row.id}>
          <FileText aria-hidden="true"/>
          <span><strong>{row.name}</strong><small>{row.format} · {bytes(row.size)}</small>
            <span role="status" aria-atomic="true"><span className="v7-sr-only">{row.name} </span>{row.message}</span></span>
          {row.state === 'failed' &&
            <Button size="large" disabled={busy || !online} aria-label={'Retry ' + row.name}
              onClick={() => void transfer.submit(port, index)}>Retry</Button>}
          {editable && <IconButton label={'Remove ' + row.name} onClick={() => transfer.remove(row.id)}><Trash2 aria-hidden="true"/></IconButton>}
        </li>)}
      </ul>
      <p>PDF, TeX or Markdown · Up to 50 MB each.</p>
      {rows.some(row => row.state === 'excluded') && <section aria-label="Not used here">
        <h3>Not used here</h3>
        {rows.map(row => row.state === 'excluded' && <p key={row.id}>{row.name} · {row.message}</p>)}
      </section>}
      {path ? <p role="status">Saved to Study · {name}</p> :
        <p className="study-source-note"><Info aria-hidden="true"/>Creates one private path and adds these sources. A failed file can be retried without creating another path.</p>}
    </section>
  </OverlayFrame>;
}
