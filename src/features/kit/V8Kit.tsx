import {Bookmark, BookOpen, FolderArchive, Plus} from 'lucide-react';
import {useId, useState, type ReactNode} from 'react';
import {
  AppBar, Banner, Checkbox, Chip, IconButton, ListRow, NoResults, ProgressRow,
  Segmented, Sheet, Skeleton, Switch, UniversalBarSlot, useSnackbar,
} from '../../ui/v8';
import './v8-kit.css';

function Group({title, children}: {title: string; children: ReactNode}) {
  return <div className="v8-kit-group"><h3>{title}</h3>{children}</div>;
}

function ComponentPanel({mode}: {mode: 'Day' | 'Night'}) {
  const heading = useId();
  const [pinned, setPinned] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [muted, setMuted] = useState(true);
  const [saved, setSaved] = useState(false);
  const [view, setView] = useState<'All' | 'Saved'>('All');
  const [due, setDue] = useState(true);
  const [archived, setArchived] = useState(false);
  const [importing, setImporting] = useState(true);
  const {show} = useSnackbar();
  function openPreferences(trigger?: HTMLButtonElement) {
    trigger?.focus({preventScroll: true});
    setSheet(true);
  }

  return <section className="v8-kit-panel" aria-labelledby={heading}
    data-v8-theme={mode === 'Day' ? 'warm-paper' : 'warm-graphite'}>
    <h2 id={heading}>{mode}</h2>

    <Group title="App bar">
      <AppBar title="Books" eyebrow="Library" onBack={() => {show({message: 'Library opened'});}}
        actions={[
          {label: 'Pin reading list', icon: <Bookmark/>, pressed: pinned, onClick: () => setPinned(!pinned)},
          {label: 'Add a book', icon: <Plus/>, onClick: event => openPreferences(event.currentTarget)},
        ]}
        menuLabel="Reading list actions" menu={[{label: 'Reading preferences', onClick: openPreferences}]}/>
    </Group>

    <Group title="Sheet">
      <Chip onClick={event => openPreferences(event.currentTarget)}>Reading preferences</Chip>
      <Sheet open={sheet} initialDetent="peek" onClose={() => setSheet(false)} title="Reading preferences"
        primary={{label: 'Done', onClick: () => setSheet(false)}}>
        <Switch label="Muted background" checked={muted} onChange={setMuted}/>
        <Checkbox label="Save to reading list" checked={saved} onChange={setSaved}/>
      </Sheet>
    </Group>

    <Group title="List row and Undo snackbar">
      {archived ? <p role="status">Notes moved to the archive.</p> : <ListRow title="Topology notes"
        subtitle="Reading list" leading={<BookOpen/>} value="12 pages" onOpen={openPreferences}
        menuLabel="Topology notes actions" swipe={{left: {
          label: 'Archive notes', icon: <FolderArchive/>,
          undo: {message: 'Notes archived', apply: () => setArchived(true), revert: () => setArchived(false)},
        }}}/>}
      <Chip onClick={event => {
        event.currentTarget.focus({preventScroll: true});
        show({message: 'Could not sync the list', action: {label: 'Retry', onClick: () => {show({message: 'List synced'});}}});
      }}>Show sync status</Chip>
    </Group>

    <Group title="Controls">
      <div className="v8-kit-controls">
        <IconButton label="Bookmark" pressed={pinned} onClick={() => setPinned(!pinned)}><Bookmark/></IconButton>
        <Chip selected={due} onClick={() => setDue(!due)}>Due today</Chip>
        <Chip disabled>Synced</Chip>
      </div>
      <Switch label="Muted background" checked={muted} onChange={setMuted}/>
      <Checkbox label="Save to reading list" checked={saved} onChange={setSaved}/>
      <Segmented label="Reading view" options={[{label: 'All', value: 'All'}, {label: 'Saved', value: 'Saved'}]}
        value={view} onChange={setView}/>
    </Group>

    <Group title="Loading and progress">
      <Skeleton rows={2} label="Loading your Library"/>
      {importing ? <ProgressRow title="Importing notes" detail="3 of 5 pages" value={60} onCancel={() => setImporting(false)}/> :
        <Chip onClick={() => setImporting(true)}>Restart import</Chip>}
      <ProgressRow title="Indexing the Library" background/>
    </Group>

    <Group title="Page feedback">
      <Banner kind="offline" detail="Your saved books are available."><p>Last saved · Real Analysis</p></Banner>
      <Banner kind="error" title="Could not refresh" onRetry={() => {show({message: 'Library refreshed'});}}>
        <p>Last saved · Introduction to Topology</p>
      </Banner>
    </Group>

    <Group title="Universal bar and no results">
      <UniversalBarSlot/>
      <NoResults query="compactness"/>
    </Group>
  </section>;
}

export default function V8Kit() {
  return <main id="main-content" className="v8-kit" aria-labelledby="v8-kit-title">
    <h1 id="v8-kit-title">Component kit</h1>
    <div className="v8-kit-modes"><ComponentPanel mode="Day"/><ComponentPanel mode="Night"/></div>
  </main>;
}
