import { useId, useRef, useState, type ReactNode } from 'react';
import { Camera, FileUp } from 'lucide-react';
import { Link } from 'react-router';
import { quickCaptureId } from '../../../data/quick-captures/model';
import { Banner, Segmented, Sheet } from '../../../ui/v8';
import type { AddRequest } from './AddBook';
import { documentLink } from './documentLink';
import { defaultPath, uploadProblem, type PathChoice } from './model';

export type ImportMode = 'file' | 'link' | 'photos';
export type ImportEntry = { mode: ImportMode; link?: string; file?: File; pathSlug?: string | null;
  lineKey?: string; current?: () => boolean; problem?: string };
const formats = [{ value: 'file', label: 'File' }, { value: 'link', label: 'arXiv / URL' },
  { value: 'photos', label: 'Camera scan' }] as const;
const documentFormats = '.pdf,.epub,.md,.markdown,.tex,.latex,.ltx,.zip,.tar.gz,.tex.gz,application/pdf,application/epub+zip,text/markdown';

type Props = {
  entry: ImportEntry;
  paths: readonly PathChoice[];
  preferredPath: string | null;
  pathsLoading: boolean;
  pathsError: boolean;
  onRetryPaths: () => void;
  busy: boolean;
  onAdd: (request: AddRequest) => void;
  onClose: () => void;
  feedback?: ReactNode;
};

export default function V8AddBook({ entry, paths, preferredPath, pathsLoading, pathsError, onRetryPaths,
  busy, onAdd, onClose, feedback }: Props) {
  const [pathId, setPathId] = useState('');
  const [mode, setMode] = useState(entry.mode);
  const [link, setLink] = useState(entry.link ?? '');
  const initialProblem = entry.problem ?? (entry.file ?
    entry.current && !entry.current() ? 'Pick this file again.' : uploadProblem(entry.file) ?? '' : '');
  const [files, setFiles] = useState<File[]>(() => entry.file && !initialProblem ? [entry.file] : []);
  const [problem, setProblem] = useState(initialProblem);
  const [dragging, setDragging] = useState(false);
  const path = paths.find(choice => choice.id === defaultPath(paths, pathId || preferredPath));
  const pathInput = useId(), linkInput = useId(), errorId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const photoDraft = useRef<{ pathId: string; captureId: string } | null>(null);

  function selectFiles(selected: File[]) {
    if (!selected.length || busy) return;
    const reason = mode === 'photos' ? (selected.some(file => !file.type.startsWith('image/')) ? 'Choose photos of the pages.' : null)
      : selected.length === 1 ? uploadProblem(selected[0]) : 'Choose one document at a time.';
    setProblem(reason ?? '');
    setFiles(reason ? [] : selected);
    photoDraft.current = null;
  }

  function add() {
    if (!path || busy) return;
    if (entry.file && files[0] === entry.file && entry.current && !entry.current()) {
      setFiles([]); setProblem('Pick this file again.'); return;
    }
    if (mode === 'link') {
      const request = documentLink(link);
      if (!request) {
        setProblem('Enter an arXiv ID or a direct HTTPS document link.');
        return;
      }
      onAdd({ ...request, path });
    } else if (mode === 'photos' && files.length) {
      if (photoDraft.current?.pathId !== path.id) photoDraft.current = { pathId: path.id, captureId: quickCaptureId() };
      onAdd({ kind: 'photos', files, path, captureId: photoDraft.current.captureId });
    } else if (files[0]) onAdd({ kind: 'file', file: files[0], path });
  }

  return <Sheet open onClose={onClose} title="Add reading material" cancelLabel={busy ? 'Close' : 'Cancel'}
    primary={{ label: busy ? 'Adding…' : mode === 'photos' ? 'Save photos' : 'Add and prepare', onClick: add,
      disabled: busy || !path || !(mode === 'link' ? link.trim() : files.length) }}>
    <form className="reader-v8-import" onSubmit={event => { event.preventDefault(); add(); }}>
      <Segmented label="Import format" options={formats.map(format => ({ ...format, disabled: busy }))}
        value={mode} onChange={value => { setMode(value); setFiles([]); setProblem(''); setDragging(false); }}/>
      {mode === 'link' ? <label className="reader-v8-field" htmlFor={linkInput}>arXiv ID or document URL
        <input id={linkInput} className="reader-v8-input" value={link} disabled={busy} maxLength={2000} autoCapitalize="none"
          spellCheck={false} placeholder="2411.04120 or https://…" aria-invalid={!!problem} aria-describedby={problem ? errorId : undefined}
          onChange={event => { setLink(event.target.value); setProblem(''); }}/>
      </label> : <div className="reader-v8-drop" data-dragging={dragging || undefined} onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        if (!busy) setDragging(true);
      }} onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }} onDrop={event => {
        event.preventDefault();
        setDragging(false);
        selectFiles(Array.from(event.dataTransfer.files));
      }}>
        <button className="v8-control v8-action-button reader-v8-pick" type="button" disabled={busy} onClick={() => picker.current?.click()}>
          {mode === 'photos' ? <Camera size={20} aria-hidden="true"/> : <FileUp size={20} aria-hidden="true"/>}
          {mode === 'photos' ? 'Choose page photos' : 'Choose a file'}
        </button>
        <input key={mode} ref={picker} type="file" hidden disabled={busy} aria-label={mode === 'photos' ? 'Page photos' : 'Reading file'}
          accept={mode === 'photos' ? 'image/*' : documentFormats} multiple={mode === 'photos'}
          capture={mode === 'photos' ? 'environment' : undefined} onChange={event => {
            selectFiles(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = '';
          }}/>
        {files.length ? <p role="status">{files.map(file => file.name).join(', ')}</p> :
          <p className="reader-v8-drop-hint">{mode === 'photos' ? 'or drop images here' : 'or drop a file here'}</p>}
      </div>}
      {mode === 'file' && <p className="reader-v8-subtle">PDF, EPUB, Markdown, or LaTeX. Up to 50 MB.</p>}
      {mode === 'photos' && <p className="reader-v8-subtle">Save the pages first, then choose when to open Claude for transcription.</p>}
      {mode === 'link' && <p className="reader-v8-subtle">Use an arXiv link or a public link to a PDF, EPUB, Markdown, or LaTeX file.</p>}
      {problem && <p className="reader-v8-import-error" id={errorId} role="alert">{problem}</p>}
      {path && <label className="reader-v8-field" htmlFor={pathInput}>Study path
        <select id={pathInput} className="reader-v8-input" value={path.id} disabled={busy} onChange={event => setPathId(event.target.value)}>
          {paths.map(option => <option key={option.id} value={option.id}>{option.title}</option>)}
        </select>
      </label>}
      {pathsError ? <Banner kind="error" title="Could not load study paths" onRetry={onRetryPaths}/> :
        !path && (pathsLoading ? <p role="status">Loading study paths…</p> : <p><Link className="reader-v8-text-link" to="/projects/new">Create a path</Link> to add material.</p>)}
      {feedback}
      <button hidden type="submit" disabled={busy} tabIndex={-1}/>
    </form>
  </Sheet>;
}
