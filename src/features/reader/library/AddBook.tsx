import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { FileArchive, FileText, Image, NotebookText, ScrollText } from 'lucide-react';
import { Link } from 'react-router';
import { quickCaptureId } from '../../../data/quick-captures/model';
import { Button, Field } from '../../../ui/v7/Controls';
import { defaultPath, type PathChoice } from './model';

export type AddRequest = { path: PathChoice } & (
  { kind: 'file'; file: File } | { kind: 'arxiv'; id: string } | { kind: 'url'; url: string } |
  { kind: 'photos'; files: readonly File[]; captureId: string }
);
type Format = 'pages' | 'latex' | 'markdown' | 'arxiv' | 'photos';
const choices = [
  { id: 'pages', title: 'PDF or EPUB', description: '.pdf, .epub', icon: FileText, accept: '.pdf,.epub,application/pdf,application/epub+zip' },
  { id: 'latex', title: 'LaTeX', description: '.tex, .zip, .tar.gz', icon: FileArchive, accept: '.tex,.latex,.ltx,.zip,.tar.gz' },
  { id: 'markdown', title: 'Markdown', description: '.md, .markdown', icon: NotebookText, accept: '.md,.markdown,text/markdown' },
  { id: 'arxiv', title: 'arXiv', description: 'ID or link', icon: ScrollText },
  { id: 'photos', title: 'Photos of pages', description: 'Transcribe with Claude', icon: Image, accept: 'image/*' },
] as const satisfies readonly { id: Format; title: string; description: string; icon: typeof FileText; accept?: string }[];

export function AddBook({ paths, preferredPath, loading, busy, onAdd, feedback }: {
  paths: readonly PathChoice[];
  preferredPath: string | null;
  loading: boolean;
  busy: boolean;
  onAdd: (request: AddRequest) => void;
  feedback?: ReactNode;
}) {
  const pathControl = useId();
  const [selectedPath, setSelectedPath] = useState('');
  const [format, setFormat] = useState<Format>();
  const [arxiv, setArxiv] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const inputs = useRef<Partial<Record<Format, HTMLInputElement | null>>>({});
  const photoDraft = useRef<{ pathId: string; captureId: string } | null>(null);
  const path = paths.find(choice => choice.id === defaultPath(paths, selectedPath || preferredPath));
  function choose(choice: Format) {
    setFiles([]);
    setFormat(choice);
    photoDraft.current = null;
    if (choice !== 'arxiv') inputs.current[choice]?.click();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !path) return;
    if (format === 'arxiv' && arxiv.trim()) onAdd({ kind: 'arxiv', id: arxiv.trim(), path });
    else if (format === 'photos' && files.length) {
      if (photoDraft.current?.pathId !== path.id) photoDraft.current = { pathId: path.id, captureId: quickCaptureId() };
      onAdd({ kind: 'photos', files, path, captureId: photoDraft.current.captureId });
    }
    else if (files[0]) onAdd({ kind: 'file', file: files[0], path });
  }
  const canSubmit = !busy && !!path && (format === 'arxiv' ? arxiv.trim().length > 0 : files.length > 0);

  return <section className="reader-add" aria-labelledby="reader-add-title">
    <h2 id="reader-add-title">Add something to read</h2>
    <form onSubmit={submit}>
      {path ? <div className="v7-field-group reader-path-select">
        <label htmlFor={pathControl}>Add to Path</label>
        <select id={pathControl} className="v7-field" value={path.id} disabled={busy} onChange={event => setSelectedPath(event.target.value)}>
          {paths.map(option => <option key={option.id} value={option.id}>{option.title}</option>)}
        </select>
      </div> : loading ? <p role="status">Loading Paths…</p> : <p><Link to="/projects/new">Create a Path</Link> to add a book.</p>}
      <div className="reader-format-choices" role="group" aria-label="Reading formats">
        {choices.map(choice => <div key={choice.id}>
          <button type="button" data-v7-state="button" aria-pressed={format === choice.id} disabled={!path || busy} onClick={() => choose(choice.id)}>
            <choice.icon size={19} aria-hidden="true"/><span>{choice.title}<small>{choice.description}</small></span>
          </button>
          {'accept' in choice && <input type="file" aria-label={`${choice.title} file`} hidden accept={choice.accept}
            multiple={choice.id === 'photos'} disabled={!path || busy} ref={element => { inputs.current[choice.id] = element; }}
            onChange={event => {
              const selected = Array.from(event.target.files ?? []);
              if (selected.length) { setFiles(selected); setFormat(choice.id); photoDraft.current = null; }
              event.target.value = '';
            }}/>}
        </div>)}
      </div>
      {format === 'arxiv' && <Field className="reader-arxiv" label="arXiv ID or link" value={arxiv} maxLength={300}
        disabled={busy} autoCapitalize="none" spellCheck={false} placeholder="2411.04120" onChange={event => setArxiv(event.target.value)}/>}
      {files.length > 0 && <p className="reader-picked-files">{files.map(file => file.name).join(', ')}</p>}
      {(format === 'arxiv' || files.length > 0) && <Button variant="primary" type="submit" loading={busy} disabled={!canSubmit}>
        {format === 'photos' ? 'Save photos' : 'Add to Library'}
      </Button>}
      {feedback}
    </form>
  </section>;
}
