import {BookOpen, ChevronRight, ClipboardList, FileText, NotebookPen, Pencil, Presentation, ScanText, Trash2} from 'lucide-react';
import {useState, type ReactNode} from 'react';
import type {Source, SourceKind} from '../../data/types';
import {useSourcePage, type useSourceTranscriptionStats} from '../../data/hooks';
import {Tex} from '../../ui/Tex';
import {Banner, ListRow, Skeleton} from '../../ui/v8';
import {demoStudyRecordId, hasPendingSourcePdf, sourceNeedsTranscription, sourcePreparation, sourceTranscriptionHref, withoutDemoTranscription} from './sourcePreparation';

const types = {
  book: {label: 'Book', Icon: BookOpen},
  notes: {label: 'Notes', Icon: NotebookPen},
  slides: {label: 'Slides', Icon: Presentation},
  problems: {label: 'Problems', Icon: ClipboardList},
  syllabus: {label: 'Syllabus', Icon: ClipboardList},
  exam: {label: 'Exam', Icon: ClipboardList},
  other: {label: 'Document', Icon: FileText},
} satisfies Record<SourceKind, {label: string; Icon: typeof FileText}>;

export function V8SourceList({sources, path, stats, offline, live, storageLabel, onOpen, onEdit, onDelete, details}: {
  sources: Source[];
  path: string;
  stats: ReturnType<typeof useSourceTranscriptionStats>;
  offline: boolean;
  live: boolean;
  storageLabel: string | null;
  onOpen: (source: Source) => void;
  onEdit: (source: Source) => void;
  onDelete: (source: Source) => void;
  details: (source: Source) => ReactNode;
}) {
  const [search, setSearch] = useState('');
  const term = sources.length > 6 ? search.trim().toLocaleLowerCase() : '';
  const visible = sources.filter(source => !term || [source.title, source.short, source.filename, types[source.kind ?? 'other'].label]
    .some(value => value.toLocaleLowerCase().includes(term)));
  const hasDemoStudyRecord = !live && sources.some(source => source.id === demoStudyRecordId);
  const studyRecord = useSourcePage(hasDemoStudyRecord ? demoStudyRecordId : '', 1);
  const counts = new Map(stats.data?.map(stat => [stat.sourceId, withoutDemoTranscription(stat, studyRecord.data)]));
  const preparationPending = stats.isPending || (hasDemoStudyRecord && studyRecord.isPending);
  const prepared = sources.reduce((total, source) => total + (counts.get(source.id)?.transcribed ?? 0), 0);
  const needsCheck = sources.reduce((total, source) => total + (counts.get(source.id)?.needsCheck ?? 0), 0);

  return <>
    {offline && <Banner kind="offline" detail="Saved sources remain available while you reconnect."/>}
    <section className="v8-source-group" aria-label="Sources for this path">
      <header><h3>Sources for this path</h3><p>{sources.length} {sources.length === 1 ? 'document' : 'documents'}</p></header>
      {sources.length > 6 && <input type="search" className="v7-field v8-list-search" aria-label="Search sources"
        placeholder="Search sources" value={search} onChange={event => setSearch(event.currentTarget.value)}/>}
      {visible.length > 0 ? <ul className="v8-source-rows source-card">{visible.map(source => {
        const stat = counts.get(source.id);
        const preparation = sourcePreparation(source, stat);
        const {label, Icon} = types[source.kind ?? 'other'];
        const open = () => onOpen(source);
        const canTranscribe = live && sourceNeedsTranscription(source, stat);
        const pageCount = hasPendingSourcePdf(source) ? null : source.pageCount;
        const meta = [label, pageCount ? `${pageCount} ${pageCount === 1 ? 'page' : 'pages'}` : null,
          stat?.transcribed ? `${stat.transcribed} prepared` : null].filter(Boolean).join(' · ');
        return <li key={source.id} data-source-row data-source-id={source.id} tabIndex={-1} aria-label={source.title}>
          <ListRow title={<Tex source={source.title}/>} menuLabel={`Actions for ${source.title}`} leading={<Icon data-source-kind={source.kind ?? 'other'}/>}
            subtitle={<>{meta}<span className="v8-source-status" data-tone={preparation.tone}>{preparation.label}</span></>}
            value={<ChevronRight size={16} aria-hidden="true"/>} onOpen={open}
            actions={[
              ...(canTranscribe ? [{label: 'Transcribe with Claude', icon: <ScanText/>, disabled: offline,
                onClick: () => window.open(sourceTranscriptionHref(source, path), '_blank', 'noopener,noreferrer')}] : []),
              {label: 'Edit', icon: <Pencil/>, disabled: offline, onClick: () => onEdit(source)},
            ]}
            swipe={{right: {label: 'Open source', icon: <BookOpen/>, onClick: open},
              left: {label: 'Delete', icon: <Trash2/>, destructive: true, disabled: offline, onClick: () => onDelete(source)}}}/>
          {details(source)}
        </li>;
      })}</ul> : <div className="v8-source-empty source-card">
        <p>{term ? 'No matching sources' : 'No sources yet'}</p>
        {term && <button type="button" className="v8-control v8-action-button" onClick={() => setSearch('')}>Clear search</button>}
      </div>}
    </section>
    {!!sources.length && <section className="v8-source-group" aria-label="Preparation">
      <h3>Preparation</h3>
      {preparationPending && !offline && <Skeleton rows={2} label="Loading source preparation"/>}
      {stats.isError && !offline && <Banner kind="error" title="Could not load preparation" onRetry={() => void stats.refetch()}/>}
      {stats.data && !preparationPending && <dl className="v8-source-record source-card">
        <div><dt>Prepared pages</dt><dd>{prepared}</dd></div>
        <div><dt>To check</dt><dd>{needsCheck}</dd></div>
        {storageLabel && <div><dt>PDF storage used</dt><dd>{storageLabel} of 1 GB</dd></div>}
      </dl>}
    </section>}
  </>;
}
