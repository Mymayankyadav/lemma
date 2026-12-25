import type {IngestProgress, Project, ProjectSummary, Source} from '../../data/types';
import {isPdfFile, isSourceFile, MAX_SOURCE_FILE_BYTES, textKind} from '../../pdf/validate';

/** Only the selected destination can resolve a transient reference. The queue
 * keeps no native URI or extracted content and never persists a File. */
export type StudySource = Pick<File, 'name' | 'type' | 'size'> & {
  resolve: () => Promise<File | null>;
  release?: () => void;
  current: () => boolean;
};
export interface StudySelection {
  sources: readonly StudySource[];
  current: () => boolean;
  back: () => void;
  open: (project: Pick<Project, 'id' | 'slug'>) => void;
}

type Path = Pick<Project, 'id' | 'slug'>;
type Row = {
  id: number;
  name: string;
  size: number;
  format: string;
  state: 'waiting' | 'adding' | 'added' | 'failed' | 'excluded';
  message: string;
  digest?: string;
};
type Snapshot = {
  name: string;
  rows: Row[];
  path: Path | null;
  busy: boolean;
  checking: boolean;
  error?: string;
};
type Port = {
  list: () => Promise<Pick<ProjectSummary, 'id' | 'slug' | 'title' | 'status' | 'system'>[]>;
  create: (input: {title: string}) => Promise<Path>;
  read: (slug: string) => Promise<{project: Path; sources: Pick<Source,'projectId' | 'status' | 'sha256'>[]}>;
  add: (input: {projectId: string; file: File; onProgress: (p: IngestProgress) => void}) => Promise<unknown>;
};

export async function fingerprint(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function prepare(source: StudySource): Omit<Row, 'id'> {
  const {name, size, type} = source;
  const format = isPdfFile(source) ? 'PDF' : textKind(source) === 'tex' ? 'TeX' : 'Markdown';
  const reason = !source.current() ? 'Pick again'
    : /^image\//i.test(type) ? 'Images cannot be study sources'
    : !isSourceFile(source) ? 'Choose a PDF, TeX or Markdown file'
    : size <= 0 ? 'This file is empty'
    : size > MAX_SOURCE_FILE_BYTES ? 'This file is over 50 MB' : null;
  return {name, size, format, state: reason ? 'excluded' : 'waiting', message: reason ?? 'Waiting'};
}

function suggestedName(rows: readonly Row[]) {
  const first = rows.find(row => row.state === 'waiting');
  return first?.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 100) ?? '';
}

export function pathNameError(value: string): string | undefined {
  const clean = value.trim();
  if (!clean) return 'Name your path to create it';
  if (clean.length > 100 || clean.normalize('NFKD').replace(/[^a-z0-9]/gi, '').length < 2)
    return 'Choose a name with at least two letters or numbers and up to 100 characters.';
}

function uploadLabel(progress: IngestProgress) {
  const {phase, page, pageCount} = progress;
  if (phase === 'saving' || phase === 'done') return 'Saving…';
  if (phase === 'uploading') return pageCount && page ? 'Uploading ' + Math.floor(100 * page / pageCount) + '%' : 'Uploading…';
  return 'Reading…';
}

/** One object per selection, including while hidden. Updating the busy bit
 * synchronously closes the interval before React disables the submit button. */
export class PathTransfer {
  private value: Snapshot;
  private listeners = new Set<() => void>();
  // One source per row, in the same order.
  private sources: StudySource[];
  private nextId = 0;
  private prepare = (source: StudySource): Row => ({id: ++this.nextId, ...prepare(source)});
  constructor(readonly selection: StudySelection, initialName = '') {
    this.sources = [...selection.sources];
    const rows = this.sources.map(this.prepare);
    this.value = {name: initialName || suggestedName(rows), rows, path: null, busy: false, checking: false};
  }
  snapshot = () => this.value;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };
  private update(patch: Partial<Snapshot>) {
    if (!this.selection.current()) return this.expire();
    this.publish(patch);
  }
  private publish(patch: Partial<Snapshot>) {
    this.value = {...this.value, ...patch};
    this.listeners.forEach(notify => notify());
  }
  /** The selection ended while the sheet is open. Ask for the files again and release the sheet. */
  private expire() {
    const rows = this.value.rows.map((row): Row => row.state === 'added' || row.state === 'excluded' ? row
      : {...row, state: 'excluded', message: 'Pick again'});
    this.publish({rows, busy: false});
  }
  private row(index: number, state: Row['state'], message: string, digest?: string) {
    const current = this.value.rows[index];
    if (current.state === state && current.message === message && digest === current.digest) return;
    if (state === 'added' || state === 'excluded') this.sources[index].release?.();
    const rows = this.value.rows.slice();
    rows[index] = {...current, state, message, digest};
    this.update({rows});
  }
  /** The name and the list of files can change until the path is being made. */
  editable = () => !this.value.path && !this.value.busy && !this.value.checking;
  rename(name: string) {
    if (this.editable()) this.update({name, error: undefined});
  }
  append(sources: readonly StudySource[]) {
    if (!this.editable() || !this.selection.current()) return;
    const rows = [...this.value.rows, ...sources.map(this.prepare)];
    this.sources.push(...sources);
    this.update({rows, name: this.value.name || suggestedName(rows)});
  }
  remove(id: number) {
    const index = this.value.rows.findIndex(row => row.id === id);
    if (index < 0 || !this.editable() || !this.selection.current()) return;
    const [source] = this.sources.splice(index, 1);
    this.update({rows: this.value.rows.filter(row => row.id !== id)});
    source.release?.();
  }

  private async create(port: Port): Promise<Path | null> {
    const title = this.value.name.trim();
    const matching = async () => (await port.list()).filter(p => !p.system && p.title.trim().toLowerCase() === title.toLowerCase());
    if (!this.value.checking) {
      if ((await matching()).length) {
        this.update({error: 'This path name is already taken.'});
        return null;
      }
      if (!this.selection.current()) return null;
      try {
        return await port.create({title});
      } catch (cause) {
        if (cause instanceof Error && 'code' in cause && ['conflict','invalid','auth'].includes(String(cause.code))) {
          this.update({error: cause.code === 'auth' ? 'Sign in again to create this path.' : 'Choose a different path name.'});
          return null;
        }
        // The insert may have completed even if we lost its response. The
        // only permitted next operation on this draft is a fresh read.
        this.update({checking: true});
      }
    }
    if (!this.selection.current()) return null;
    const matches = await matching();
    if (matches.length !== 1 || matches[0].status !== 'planning' || matches[0].title !== title) return null;
    const {id, slug} = matches[0];
    return {id, slug};
  }

  private async upload(port: Port, path: Path, index: number) {
    const source = this.sources[index];
    const valid = () => this.selection.current() && source.current();
    let digest = this.value.rows[index].digest;
    const alreadySaved = async () => {
      const result = await port.read(path.slug);
      if (result.project.id !== path.id) throw new Error('Changed path');
      return result.sources.some(row => row.projectId === path.id && row.status === 'ready' && row.sha256 === digest);
    };
    try {
      if (!valid()) return this.row(index, 'excluded', 'Pick again');
      if (digest && await alreadySaved()) return this.row(index, 'added', 'Added', digest);
      if (!valid()) return this.row(index, 'excluded', 'Pick again');
      const file = await source.resolve();
      if (!valid() || !file || file.size !== source.size || file.type !== source.type || file.name !== source.name ||
          !isSourceFile(file)) return this.row(index, 'excluded', 'Pick again');
      this.row(index, 'adding', 'Reading…', digest);
      const hash = await fingerprint(file);
      if (!valid() || (digest && digest !== hash)) return this.row(index, 'excluded', 'Pick again');
      if (this.value.rows.some((row, i) => i !== index && row.digest === hash && row.state !== 'excluded'))
        return this.row(index, 'excluded', 'Already in this path');
      digest = hash;
      await port.add({projectId: path.id, file, onProgress: progress => {
        if (valid()) this.row(index, 'adding', uploadLabel(progress), digest);
      }});
      this.row(index, 'added', 'Added', digest);
    } catch {
      if (!valid()) return this.row(index, 'excluded', 'Pick again');
      if (digest && await alreadySaved().catch(() => false)) this.row(index, 'added', 'Added', digest);
      else this.row(index, 'failed', 'Failed', digest);
    }
  }

  async submit(port: Port, retry?: number) {
    const {busy, name, path, rows} = this.value;
    if (busy || pathNameError(name)) return;
    if (!this.selection.current()) return this.expire();
    if (retry === undefined) {
      if (path) return;
      for (const [index, row] of rows.entries()) {
        if (row.state === 'waiting' && !this.sources[index].current())
          this.row(index, 'excluded', 'Pick again');
      }
      if (!this.value.checking && !this.value.rows.some(row => row.state === 'waiting')) return;
    } else if (!path || rows[retry]?.state !== 'failed') return;
    this.update({busy: true, error: undefined});
    try {
      const target = path ?? await this.create(port);
      if (!target || !this.selection.current()) return;
      this.update({path: target, checking: false});
      for (const [i, row] of this.value.rows.entries()) {
        if (!this.selection.current()) return;
        if (retry !== undefined ? i === retry : row.state === 'waiting') await this.upload(port, target, i);
      }
    } catch {
      this.update({error: 'Could not check your paths. Your selection is still here.'});
    } finally {
      this.update({busy: false});
    }
  }
}
