import {ArrowDown, ArrowUp, BookOpenCheck, Check, Circle, Download, ExternalLink, GripVertical, Trash2} from 'lucide-react';
import {v12On} from '../../../ui/v12/flag';
import {useEffect, useRef, useState, type PointerEvent} from 'react';
import {lifeHttpUrl} from '../../../data/life/prefill';
import {Banner, IconButton, ListRow, useUndo} from '../../../ui/v8';
import {LifePanel} from '../Layout';
import {LifeEmpty} from '../LifeStates';
import {LifeWorkspaceLink} from '../links';
import {useLifeStoredUndo} from '../storedUndo';
import {applyCollectionChange, collectionCell, collectionCsv, downloadLifeFile, type Collection, type CollectionRow} from './collections';
import {ReferenceStatuses, useReferenceProgress} from './referenceProgress';

export function exportCollection(collection: Collection) {
  downloadLifeFile(collection.title.replace(/[\\/:]/g, '-') + '.csv',
    new Blob([collectionCsv(collection.rows, collection.columns)], {type: 'text/csv;charset=utf-8'}));
}

function firstReferenceUrl(collection: Collection, row: CollectionRow) {
  if (!collection.columns) return lifeHttpUrl(row.url ?? '');
  for (const column of collection.columns) {
    if (column.type !== 'url') continue;
    const {value} = collectionCell(row, column);
    if (typeof value === 'string') {
      const url = lifeHttpUrl(value);
      if (url) return url;
    }
  }
  return lifeHttpUrl(row.url ?? '');
}

function ReferenceFields({collection, row, onConfirm}: {collection: Collection; row: CollectionRow; onConfirm: () => void}) {
  if (!collection.columns) return null;
  const cells = collection.columns.flatMap(column => {
    const {value, text} = collectionCell(row, column);
    const key = column.key ?? column.name;
    if (value === null || value === '' || (key === 'title' && value === row.title)) return [];
    return [{key, name: column.name, text, url: column.type === 'url' && typeof value === 'string' ? value : null}];
  });
  if (row.url && !cells.some(cell => cell.url === row.url)) {
    cells.push({key: '__source', name: 'Source', text: row.url, url: row.url});
  }
  return cells.length > 0 && <dl className="life-collection-values life-v8-reference">{cells.map(cell => <div key={cell.key}>
    <dt>{cell.name}</dt><dd>{cell.url ? <LifeWorkspaceLink url={cell.url} onConfirm={onConfirm}>{cell.text}</LifeWorkspaceLink> : cell.text}</dd>
  </div>)}</dl>;
}

type Drag = {pointerId: number; position: number; start: number; target: number};
type LinkPress = {pointerId: number; position: number; x: number; y: number};

export function CollectionDetail({collection, demo, offline, back}: {collection: Collection; demo: boolean; offline: boolean; back: () => void}) {
  const runUndo = useUndo();
  const {busy, operation} = useLifeStoredUndo(demo, ['life-collections', demo]);
  const progress = useReferenceProgress(demo, offline);
  const list = useRef<HTMLUListElement>(null);
  const drag = useRef<Drag>(null);
  const dragged = useRef(false);
  const linkPress = useRef<LinkPress>(null);
  const blockLinkClick = useRef<number | null>(null);
  const refocus = useRef<{to: number; trigger: HTMLElement} | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const rows = [...collection.rows].sort((a, b) => a.position - b.position);
  const disabled = offline || busy;
  const first = rows.map(row => ({row, link: firstReferenceUrl(collection, row)})).find(item => item.link);

  useEffect(() => {
    if (busy || !refocus.current) return;
    const {to, trigger} = refocus.current;
    refocus.current = null;
    if (document.activeElement === trigger) {
      list.current?.querySelector<HTMLButtonElement>(`[data-position="${to}"] .life-collection-drag`)?.focus({preventScroll: true});
    }
  }, [busy]);

  function move(position: number, to: number | undefined, trigger?: HTMLElement) {
    if (disabled || to === undefined || position === to) return;
    runUndo(operation('Reference moved', async () => {
      const receipt = await applyCollectionChange(demo, collection, {type: 'move', position, toPosition: to});
      if (trigger) refocus.current = {to, trigger};
      return receipt;
    }, 'collection:' + collection.id));
  }

  function start(event: PointerEvent<HTMLButtonElement>, position: number) {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    dragged.current = false;
    drag.current = {pointerId: event.pointerId, position, start: event.clientY, target: position};
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function track(event: PointerEvent<HTMLButtonElement>) {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointerId || Math.abs(event.clientY - state.start) < 8) return;
    dragged.current = true;
    const row = document.elementFromPoint?.(event.clientX, event.clientY)?.closest<HTMLElement>('[data-position]');
    state.target = row && list.current?.contains(row) ? Number(row.dataset.position) : state.position;
    setTarget(state.target);
  }

  function cancel() {
    drag.current = null;
    setTarget(null);
  }

  function drop(event: PointerEvent<HTMLButtonElement>) {
    const state = drag.current;
    if (state?.pointerId !== event.pointerId) return;
    track(event);
    cancel();
    if (dragged.current) move(state.position, state.target);
  }

  // ListRow handles its own main button. A nested link needs the same protection
  // while a swipe is saving and the reference is still displayed.
  function startLinkPress(event: PointerEvent<HTMLLIElement>, position: number) {
    if (!event.isPrimary || event.button !== 0) return;
    blockLinkClick.current = null;
    linkPress.current = null;
    if (!(event.target instanceof Element) || !event.target.closest('.v8-list-gesture')) return;
    linkPress.current = {pointerId: event.pointerId, position, x: event.clientX, y: event.clientY};
  }

  function protectLinkPress(event: PointerEvent<HTMLLIElement>) {
    const point = linkPress.current;
    if (!point || point.pointerId !== event.pointerId) return;
    const dx = Math.abs(event.clientX - point.x);
    if (dx >= 8 && dx > Math.abs(event.clientY - point.y) * 1.3) blockLinkClick.current = point.position;
  }

  // V12 (frame life-web-collection): the collection names the bar over "Web", and Export CSV sits in its menu.
  const v12 = v12On();
  const exportAction = {label: 'Export CSV', icon: <Download/>, onClick: () => exportCollection(collection)};
  return <LifePanel page="web" label="Web collection" onBack={back} title={collection.title} parent="Web"
    actions={v12 ? [] : [exportAction]} menu={v12 ? [exportAction] : undefined} menuLabel="Collection actions">
    {v12 ? <header className="life-v12-head">
      <p className="v12-kicker">Life · Web collection</p>
      <p className="v12-support">Open a related reading or review its preparation status.</p>
    </header> : <h2 className="life-v8-title">{collection.title}</h2>}
    {offline && <Banner kind="offline" detail="Showing your last loaded collection."/>}
    <section className="life-v8-group life-v8-card" aria-labelledby="life-collection-details">
      <h3 id="life-collection-details">Collection details</h3>
      <dl className="life-v8-values">
        <div><dt>References</dt><dd>{rows.length}</dd></div>
        <div><dt>Read</dt><dd>{rows.filter(row => row.read_at).length}</dd></div>
        <div><dt>Prepared</dt><dd>{rows.filter(row => row.prepared_at).length}</dd></div>
      </dl>
    </section>
    <section className="life-v8-group" aria-labelledby="life-saved-references">
      <h3 id="life-saved-references">Saved references</h3>
      {rows.length > 0 ? <ul ref={list} className="life-v8-card-list life-v8-rows">{rows.map((row, index) => {
        const title = row.title ?? 'Untitled reference';
        const before = rows[index - 1]?.position;
        const after = rows[index + 1]?.position;
        const legacyLink = !collection.columns && row.url;
        const opened = () => progress.change(collection.id, row, 'read', true);
        const statusDisabled = offline || progress.isPending || !row.reference_id;
        return <li key={row.position} data-position={row.position} data-reorder-target={target === row.position || undefined}
          onPointerDownCapture={event => startLinkPress(event, row.position)} onPointerMoveCapture={protectLinkPress}
          onPointerUpCapture={event => {protectLinkPress(event); linkPress.current = null;}}
          onPointerCancelCapture={() => {linkPress.current = null;}} onClickCapture={event => {
            if (blockLinkClick.current !== row.position || event.detail === 0 || !(event.target instanceof Element) ||
              !event.target.closest('.life-workspace-link')) return;
            blockLinkClick.current = null;
            event.preventDefault();
            event.stopPropagation();
          }}>
          <div className="life-collection-row">
            <ListRow leading={<ExternalLink/>} title={legacyLink ? <LifeWorkspaceLink key={row.reference_id}
              url={row.url} onConfirm={opened}>{title}</LifeWorkspaceLink> : title}
              subtitle={<span className="life-v8-row-meta">
                {row.note && <span>{row.note}</span>}
                <ReferenceStatuses row={row}/>
              </span>} menuLabel={`Actions for ${title}`} actions={[
                {label: row.read_at ? 'Mark unread' : 'Mark read', icon: row.read_at ? <Circle/> : <Check/>,
                  disabled: statusDisabled, onClick: () => progress.change(collection.id, row, 'read', !row.read_at)},
                {label: row.prepared_at ? 'Unmark prepared' : 'Mark prepared', icon: <BookOpenCheck/>,
                  disabled: statusDisabled, onClick: () => progress.change(collection.id, row, 'prepared', !row.prepared_at)},
                {label: 'Move up', icon: <ArrowUp/>, disabled: disabled || before === undefined, onClick: () => move(row.position, before)},
                {label: 'Move down', icon: <ArrowDown/>, disabled: disabled || after === undefined, onClick: () => move(row.position, after)},
              ]} swipe={{left: {label: 'Remove reference', icon: <Trash2/>, disabled, destructive: true,
                undo: operation('Reference removed', () => applyCollectionChange(demo, collection, {type: 'remove', position: row.position}), 'collection:' + collection.id)}}}/>
            {rows.length > 1 && <IconButton label={`Reorder ${title}`} className="life-collection-drag" disabled={disabled}
              aria-keyshortcuts="ArrowUp ArrowDown" onPointerDown={event => start(event, row.position)}
              onPointerMove={track} onPointerUp={drop} onPointerCancel={cancel} onLostPointerCapture={cancel}
              onKeyDown={event => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                move(row.position, event.key === 'ArrowUp' ? before : after, event.currentTarget);
              }} onClick={event => {
                if (!event.detail || !dragged.current) {
                  event.currentTarget.closest('li')?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.click();
                }
                dragged.current = false;
              }}><GripVertical/></IconButton>}
          </div>
          <ReferenceFields key={row.reference_id} collection={collection} row={row} onConfirm={opened}/>
        </li>;
      })}</ul> : <LifeEmpty title="No references in this collection" action={{label: 'Back to collections', onClick: back}}/>}
    </section>
    {first && <div className="life-collection-start">
      <LifeWorkspaceLink key={first.row.reference_id} url={first.link} className="life-collection-start-button v8-action-button v8-primary"
        onConfirm={() => progress.change(collection.id, first.row, 'read', true)}>Start with 1</LifeWorkspaceLink>
    </div>}
  </LifePanel>;
}
