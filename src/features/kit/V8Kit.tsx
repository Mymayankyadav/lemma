import {Bookmark, BookOpen, FolderArchive, Plus} from 'lucide-react';
import {useId, useState, type ReactNode} from 'react';
import {
  AppBar, Banner, Checkbox, Chip, IconButton, ListRow, NoResults, ProgressRow,
  Segmented, Sheet, Skeleton, Switch, UniversalBarSlot, useSnackbar,
} from '../../ui/v8';
import './v8-kit.css';
import {BarSlot, SheetHead, V12Bar, V12Icon, v12On} from '../../ui/v12';
import {useDetailBack} from '../../app/v7/useDetailBack';

function Group({title, children}: {title: string; children: ReactNode}) {
  return <div className="v8-kit-group"><h3>{title}</h3>{children}</div>;
}

/** V12 (spec section 6): the four bar tiers, as each screen draws them. Hub: the mark, the place, Search · Inbox · More.
 *  Detail: Back, the title over its parent line, at most two actions. Focus: Close, a centred context over its step
 *  line, one action. Sheet: the grabber, the title and Close. */
function V12Tiers() {
  const {show} = useSnackbar();
  const sheet = useId();
  const say = (message: string) => () => {show({message});};
  return <div className="v12-kit-tiers">
    <figure data-v12-kit-tier="hub"><figcaption>Hub</figcaption>
      <V12Bar tier="hub" titleAs="div" title="Today" trailing={[
        <BarSlot key="search" icon="search" label="Search" onClick={say('Search opened')}/>,
        <BarSlot key="inbox" icon="inbox" label="Inbox" onClick={say('Inbox opened')}/>,
        <BarSlot key="more" icon="more" label="More" onClick={say('More opened')}/>,
      ]}/></figure>
    <figure data-v12-kit-tier="detail"><figcaption>Detail</figcaption>
      <V12Bar tier="detail" titleAs="div" title="Money" sub="Life" onBack={say('Back to Life')}
        actions={[{label: 'Search', icon: <V12Icon name="search"/>, onClick: say('Search opened')}]}/></figure>
    <figure data-v12-kit-tier="focus"><figcaption>Focus</figcaption>
      <V12Bar tier="focus" titleAs="div" title="Real Analysis · CP4" sub="Compactness · Step 3 of 4" onClose={say('Session closed')}
        trailing={[<button key="timer" type="button" className="v12-action-chip" aria-label="Study timer, 12:04" onClick={say('Timer paused')}>
          <V12Icon name="timer"/><span>12:04</span></button>]}/></figure>
    <figure data-v12-kit-tier="sheet"><figcaption>Sheet</figcaption>
      <div className="v12-kit-sheet"><SheetHead id={sheet} title="Reading preferences" onClose={say('Sheet closed')}/></div></figure>
  </div>;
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

    {v12On() && <Group title="App bar tiers"><V12Tiers/></Group>}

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

/** V12 (frame kit): the kit is a detail screen under Settings; its h1 stays for assistive technology. */
function KitBar() {
  const goBack = useDetailBack('/settings');
  return <V12Bar tier="detail" titleAs="p" title="Component kit" sub="Settings" onBack={goBack}/>;
}

export default function V8Kit() {
  const v12 = v12On();
  return <main id="main-content" className="v8-kit" aria-labelledby="v8-kit-title">
    {v12 && <KitBar/>}
    <h1 id="v8-kit-title" className={v12 ? 'v7-sr-only' : undefined}>Component kit</h1>
    <div className="v8-kit-modes"><ComponentPanel mode="Day"/><ComponentPanel mode="Night"/></div>
  </main>;
}
