import {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Link} from 'react-router';
import {Check, ChevronDown, ChevronRight, Circle, CircleDashed, Contrast, Minus, Search} from 'lucide-react';
import {IconButton, Segmented} from '../../../ui/v8';
import {
  bookReadPercent, LAYER_TITLE, READER_LAYERS, readingProgressKey, sectionPath,
  type ProgressState, type ReaderBook, type ReadingLayer, type ReadingSection, type SectionIndex,
} from '../shared/readingModel';
import './readerContents.css';

const stateLabels: Record<ProgressState, string> = {
  done: 'Done', skimmed: 'Skimmed', reading: 'Reading', skipped: 'Skipped', unread: 'Unread',
};

type ContentsProps = {
  book: ReaderBook; index: SectionIndex; section: ReadingSection; layer: ReadingLayer; onVisit?: () => void;
};

export default function ReaderContents({book, index, section, layer, onVisit}: ContentsProps) {
  const progress = new Map(book.progress.map(row => [readingProgressKey(row.sectionId, row.layer), row.state]));
  const percent = bookReadPercent({...index, contents: index.ordered}, book.progress.filter(row => row.layer === layer));
  return <nav className="reader-contents reader-tools-contents" aria-label="Book contents">
    <div className="reader-contents-progress">
      <span>{LAYER_TITLE[layer]} progress</span><span>{percent}% read</span>
      <progress aria-label={LAYER_TITLE[layer] + ' progress'} max={100} value={percent}/>
    </div>
    <ol>{index.ordered.map(({section: entry, depth}) => {
      const state = progress.get(readingProgressKey(entry.id, layer));
      const current = entry.id === section.id;
      return <li key={entry.id} style={{paddingInlineStart: Math.min(depth, 4) * 6}}>
        <Link className="reader-contents-link" to={sectionPath(book.id, {sectionId: entry.id}, layer)}
          state={{readerFocus: 'heading'}} onClick={onVisit} aria-current={current ? 'location' : undefined}>
          {state === 'done' ? <Check size={16} aria-hidden="true"/> : current
            ? <CircleDashed size={16} aria-hidden="true"/> : <Circle size={16} aria-hidden="true"/>}
          <span>{entry.label && <>{entry.label} · </>}{entry.title}</span>
        </Link>
        <dl className="reader-contents-layers">
          {READER_LAYERS.map(choice => {
            const minutes = entry.minutes[choice];
            const status = progress.get(readingProgressKey(entry.id, choice)) ?? 'unread';
            return <div key={choice}>
              <dt>{LAYER_TITLE[choice]}</dt>
              <dd>{minutes !== undefined && <>{Math.max(1, Math.round(minutes))} min · </>}{stateLabels[status]}</dd>
            </div>;
          })}
        </dl>
      </li>;
    })}</ol>
  </nav>;
}

type ContentsNode = {
  entry: SectionIndex['ordered'][number];
  children: ContentsNode[];
  sections: SectionIndex['ordered'];
};

const stateIcons = {done: Check, skimmed: CircleDashed, reading: Contrast, skipped: Minus, unread: Circle};
const readable = ({section}: SectionIndex['ordered'][number]) => !['part', 'chapter'].includes(section.kind);
const titleFor = (section: ReadingSection) => section.label ? section.label + ' · ' + section.title : section.title;

function contentsTree(index: SectionIndex) {
  const roots: ContentsNode[] = [], ancestors: ContentsNode[] = [];
  for (const entry of index.ordered) {
    const node: ContentsNode = {entry, children: [], sections: [entry]};
    ancestors.length = entry.depth;
    const parent = ancestors.at(-1);
    (parent?.children ?? roots).push(node);
    for (const ancestor of ancestors) ancestor.sections.push(entry);
    ancestors.push(node);
  }
  return roots;
}

function filterContents(nodes: ContentsNode[], query: string): ContentsNode[] {
  if (!query) return nodes;
  return nodes.flatMap(node => {
    if (titleFor(node.entry.section).toLocaleLowerCase().includes(query)) return [node];
    const children = filterContents(node.children, query);
    return children.length ? [{...node, children}] : [];
  });
}

function layerMinutes(entries: ReadingSection[], layer: ReadingLayer) {
  const values = entries.flatMap(section => {
    const value = section.minutes[layer];
    return value === undefined ? [] : [value];
  });
  return values.length ? Math.max(1, Math.round(values.reduce((sum, value) => sum + value, 0))) : undefined;
}

export function V8ReaderContents({book, index, section, layer, onVisit}: ContentsProps) {
  const [choice, setChoice] = useState(layer);
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const currentLink = useRef<HTMLAnchorElement>(null);
  const tree = useMemo(() => contentsTree(index), [index]);
  const readingEntries = useMemo(() => new Set(index.contents.map(({section}) => section.id)), [index]);
  const query = filter.trim().toLocaleLowerCase();
  const filtered = useMemo(() => filterContents(tree, query), [tree, query]);
  const progress = useMemo(() => new Map(book.progress.map(row =>
    [readingProgressKey(row.sectionId, row.layer), row.state])), [book.progress]);
  const selectedProgress = book.progress.filter(row => row.layer === choice);
  const countable = index.contents.filter(readable);
  const timeEntries = (countable.length ? countable : index.contents).map(({section}) => section);
  const total = bookReadPercent(index, selectedProgress);

  useLayoutEffect(() => {
    const link = currentLink.current;
    const pane = link?.closest<HTMLElement>('.v8-sheet-body,.reader-contents-pane');
    if (!link || !pane) return;
    const viewport = pane.getBoundingClientRect();
    const row = link.getBoundingClientRect();
    if (row.bottom > viewport.bottom) pane.scrollTop += row.bottom - viewport.bottom;
    else if (row.top < viewport.top) pane.scrollTop -= viewport.top - row.top;
  }, [section.id]);

  function toggle(id: string) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function sectionList(nodes: ContentsNode[]) {
    return <ol>{nodes.map(({entry: {section: item}, children, sections}) => {
      const current = item.id === section.id;
      const state = progress.get(readingProgressKey(item.id, choice)) ?? (current && choice === layer ? 'reading' : 'unread');
      const StateIcon = stateIcons[state];
      const hasChildren = children.length > 0;
      const expanded = hasChildren && (!!query || !collapsed.has(item.id));
      const chapter = item.kind === 'chapter';
      const chapterPercent = chapter ? bookReadPercent({...index,
        contents: sections.filter(({section}) => readingEntries.has(section.id))}, selectedProgress) : 0;
      const label = titleFor(item);
      const subtitle = READER_LAYERS.flatMap(name => {
        const minutes = layerMinutes([item], name);
        return minutes === undefined ? [] : [{name, minutes}];
      });
      return <li key={item.id}>
        <div className="reader-v8-contents-row" data-reader-contents-branch={hasChildren || undefined}>
          {hasChildren && <IconButton label={label + ' subsections'} aria-expanded={expanded}
            disabled={!!query} onClick={() => toggle(item.id)}>{expanded ? <ChevronDown/> : <ChevronRight/>}</IconButton>}
          <Link ref={current ? currentLink : undefined} className="reader-v8-contents-link"
            to={sectionPath(book.id, {sectionId: item.id}, choice)} state={{readerFocus: 'heading'}}
            aria-current={current && choice === layer ? 'location' : undefined} onClick={onVisit}>
            <StateIcon size={16} role="img" aria-label={stateLabels[state]}/>
            <span>{label}</span>
          </Link>
        </div>
        {subtitle.length > 0 && <dl className="reader-v8-section-times">
          {subtitle.map(({name, minutes}) => <div key={name} data-reader-active-layer={name === choice || undefined}>
            <dt>{LAYER_TITLE[name]}</dt><dd>{minutes} min</dd>
          </div>)}
        </dl>}
        {chapter && <div className="reader-v8-contents-progress">
          <progress aria-label={item.title + ' progress'} max={100} value={chapterPercent}/>
          <span>{chapterPercent}% read</span>
        </div>}
        {expanded && sectionList(children)}
      </li>;
    })}</ol>;
  }

  return <nav className="reader-v8-contents" aria-label="Book contents">
    <label className="reader-v8-contents-filter">
      <Search size={16} aria-hidden="true"/>
      <input type="search" aria-label="Filter contents" placeholder="Filter contents" value={filter}
        onChange={event => setFilter(event.currentTarget.value)}/>
    </label>
    <Segmented label="Contents layer" options={READER_LAYERS.map(value => {
      const minutes = layerMinutes(timeEntries, value);
      return {value, label: <span>{LAYER_TITLE[value]}{minutes !== undefined && <small>{minutes} min</small>}</span>};
    })} value={choice} onChange={setChoice}/>
    <div className="reader-v8-contents-progress">
      <progress aria-label={LAYER_TITLE[choice] + ' book progress'} max={100} value={total}/>
      <span>{total}% read</span>
    </div>
    {filtered.length ? sectionList(filtered) : <p role="status">No sections match.</p>}
  </nav>;
}
