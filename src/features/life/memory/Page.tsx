import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Plus} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {Button, Switch} from '../../../ui/v7/components';
import {Banner, Chip, Sheet, Skeleton, Switch as V8Switch} from '../../../ui/v8';
import {LifeGate, LifePanel} from '../Layout';
import {LifeEmpty, useLifeOffline} from '../LifeStates';
import {MemoryProposals} from './Proposals';
import {SavedMemories} from './SavedMemories';
import {createCategory, createMemory, loadCategories, loadMemories, MEMORY_PAGE_SIZE, setChatAccess, type Memory} from './memories';

function MemoryList({memories, complete}: {memories: Memory[]; complete: boolean}) {
  return memories.length ? <ul>{memories.map(memory => <li key={memory.id}>
    <strong>{memory.title}</strong><small>{memory.source_label ?? 'Saved in Lemma'}</small>
    <p className="life-data-copy">{memory.body}</p>
  </li>)}</ul> : complete && <p>No memories in this category.</p>;
}

function LifeMemory() {
  const demo = getMode() === 'demo';
  const v8 = isFlagOn('v8Look');
  const offline = useLifeOffline();
  const cache = useQueryClient();
  const memoryKey = v8 ? ['life-memories', demo, 'editable'] as const : ['life-memories', demo] as const;
  const categoryKey = ['life-memory-categories', demo] as const;
  const categories = useQuery({queryKey: categoryKey, queryFn: () => loadCategories(demo)});
  const memories = useInfiniteQuery({queryKey: memoryKey, initialPageParam: 0,
    queryFn: ({pageParam}) => loadMemories(demo, pageParam, v8),
    getNextPageParam: (last, _pages, offset) => last.length > MEMORY_PAGE_SIZE ? offset + MEMORY_PAGE_SIZE : undefined,
  });
  const groups = new Map<string | null, Memory[]>();
  for (const page of memories.data?.pages ?? []) {
    for (const memory of page.slice(0, MEMORY_PAGE_SIZE)) {
      const group = groups.get(memory.category_id);
      if (group) group.push(memory);
      else groups.set(memory.category_id, [memory]);
    }
  }
  const refreshCategories = () => cache.invalidateQueries({queryKey: categoryKey});
  const toggle = useMutation({mutationFn: ({id, enabled}: {id: string; enabled: boolean}) => setChatAccess(demo, id, enabled), onSuccess: refreshCategories});
  const addCategory = useMutation({mutationFn: (label: string) => createCategory(demo, label), onSuccess: refreshCategories});
  const addMemory = useMutation({mutationFn: (memory: Omit<Memory, 'id'>) => createMemory(demo, memory),
    onSuccess: () => cache.invalidateQueries({queryKey: memoryKey}),
  });
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState('');
  const [sheet, setSheet] = useState<'category' | 'memory' | null>(null);

  function saveCategory() {
    if ((!v8 || (!offline && !addCategory.isPending)) && label.trim()) {
      addCategory.mutate(label.trim(), {onSuccess: () => {setLabel(''); setSheet(null);}});
    }
  }

  function submitCategory(event: FormEvent) {
    event.preventDefault();
    saveCategory();
  }

  function saveMemory() {
    if ((v8 && (offline || addMemory.isPending)) || !title.trim() || !body.trim()) return;
    addMemory.mutate({title: title.trim(), body: body.trim(), category_id: category || null},
      {onSuccess: () => {setTitle(''); setBody(''); setSheet(null);}});
  }

  function submitMemory(event: FormEvent) {
    event.preventDefault();
    saveMemory();
  }

  const create = () => {if (!offline) setSheet('memory');};
  if (v8) {
    const categoryList = categories.data ?? [];
    const visible = Array.from(groups).filter(([id]) => categoryFilter === null || categoryFilter === id);
    return <LifePanel page="memory" label="Memories">
      {offline && <Banner kind="offline" detail={memories.data ? 'Showing your last loaded memories.' : 'Reconnect to load your memories.'}/>}
      <MemoryProposals demo={demo} offline={offline} categories={categoryList} onCreate={create}/>
      <section className="life-v8-group" aria-labelledby="life-saved-memory">
        <h2 id="life-saved-memory" tabIndex={-1}>Saved memories</h2>
        {(categories.isPending || memories.isPending) && !offline && <Skeleton label="Loading saved memories"/>}
        {categories.isError && !offline && <Banner kind="error" title="Memory categories could not be loaded"
          onRetry={() => {void categories.refetch();}}/>}
        {memories.isError && !offline && <Banner kind="error" title="Memories could not be loaded"
          onRetry={() => {void (memories.isFetchNextPageError ? memories.fetchNextPage() : memories.refetch());}}/>}
        {categoryList.length > 0 && <div className="life-controls" role="group" aria-label="Memory categories">
          <Chip selected={categoryFilter === null} onClick={() => setCategoryFilter(null)}>All categories</Chip>
          {categoryList.map(group => <Chip key={group.id} selected={categoryFilter === group.id} onClick={() => setCategoryFilter(group.id)}>
            {group.label} · {groups.get(group.id)?.length ?? 0}{memories.hasNextPage ? '+' : ''}
          </Chip>)}
        </div>}
        {visible.map(([id, rows]) => {
          const group = categoryList.find(item => item.id === id);
          return <div key={id ?? 'uncategorized'} className="life-v8-group">
            <h3>{group?.label ?? (id ? 'Category' : 'Uncategorized')}</h3>
            <SavedMemories memories={rows} categories={categoryList} demo={demo} offline={offline} chatReadable={id ? group?.chat_readable : false}/>
          </div>;
        })}
        {memories.isSuccess && visible.length === 0 && !memories.hasNextPage && <LifeEmpty
          title={categoryFilter ? 'No memories in this category' : 'No saved memories'}
          action={offline ? {label: 'View activity', to: '/life'} : {label: 'Add memory', onClick: create}}/>}
        {memories.hasNextPage && <button type="button" className="v8-control v8-action-button" disabled={memories.isFetchingNextPage || offline}
          onClick={() => {void memories.fetchNextPage();}}>Load more memories</button>}
        {visible.length > 0 && <button type="button" className="v8-control v8-action-button" disabled={offline} onClick={create}>
          <Plus size={18} aria-hidden="true"/>Add memory</button>}
      </section>
      {categories.data && <section className="life-v8-group" aria-labelledby="life-memory-access">
        <h2 id="life-memory-access">Categories and chat access</h2>
        {toggle.isError && <Banner kind="error" title={toggle.error.message}/>}
        {categoryList.length > 0 && <ul className="life-v8-card-list life-v8-rows">{categoryList.map(group => <li key={group.id}>
          <V8Switch label={`${group.label} · Chats can read this`} checked={group.chat_readable}
            disabled={toggle.isPending || offline} onChange={enabled => toggle.mutate({id: group.id, enabled})}/>
        </li>)}</ul>}
        <button type="button" className="v8-control v8-action-button" disabled={offline} onClick={() => setSheet('category')}>
          <Plus size={18} aria-hidden="true"/>New category</button>
      </section>}
      <Sheet open={sheet === 'category'} title="New category" onClose={() => setSheet(null)}
        primary={{label: 'Create category', onClick: saveCategory, disabled: !label.trim() || addCategory.isPending || offline}}>
        <form className="life-memory-form" onSubmit={submitCategory}>
          <label htmlFor="memory-category-name">Category name</label>
          <input id="memory-category-name" className="v7-input" value={label} maxLength={100}
            onChange={event => setLabel(event.target.value)} required/>
          {addCategory.isError && <Banner kind="error" title={addCategory.error.message}/>}
        </form>
      </Sheet>
      <Sheet open={sheet === 'memory'} title="Add memory" onClose={() => setSheet(null)}
        primary={{label: 'Save memory', onClick: saveMemory, disabled: !title.trim() || !body.trim() || addMemory.isPending || offline}}>
        <form className="life-memory-form" onSubmit={submitMemory}>
          <label htmlFor="memory-title">Title</label>
          <input id="memory-title" className="v7-input" maxLength={160} value={title}
            onChange={event => setTitle(event.target.value)} required/>
          <label htmlFor="memory-body">What to remember</label>
          <textarea id="memory-body" className="v7-input" rows={4} maxLength={8000} value={body}
            onChange={event => setBody(event.target.value)} required/>
          <label htmlFor="memory-category">Category</label>
          <select id="memory-category" className="v7-input" value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">Uncategorized</option>
            {categoryList.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
          {addMemory.isError && <Banner kind="error" title={addMemory.error.message}/>}
        </form>
      </Sheet>
    </LifePanel>;
  }

  return <LifePanel page="memory" label="Memories">
      <MemoryProposals demo={demo} offline={false} categories={[]} onCreate={create}/>
      <h2>Memories</h2>
      {(categories.isPending || memories.isPending) && <p role="status">Loading memories…</p>}
      {categories.isError && <p role="alert">Memory categories could not be loaded. <Button onClick={() => void categories.refetch()}>Retry</Button></p>}
      {memories.isError && !memories.isFetchNextPageError && <p role="alert">Memories could not be loaded. <Button onClick={() => void memories.refetch()}>Retry</Button></p>}
      {toggle.isError && <p role="alert">{toggle.error.message}</p>}
      {categories.data && <>
        {categories.data.length > 0 && <div className="life-controls" role="group" aria-label="Memory categories">
          <Button variant="secondary" aria-pressed={categoryFilter === null} onClick={() => setCategoryFilter(null)}>All categories</Button>
          {categories.data.map(group => <Button key={group.id} variant="secondary" aria-pressed={categoryFilter === group.id}
            onClick={() => setCategoryFilter(group.id)}>{group.label} · {groups.get(group.id)?.length ?? 0}{memories.hasNextPage ? '+' : ''}</Button>)}
        </div>}
        {memories.isSuccess && groups.size === 0 && <p>No memories yet. Save a memory below.</p>}
        <ul className="life-data-list">{categories.data.filter(group => categoryFilter === null || categoryFilter === group.id).map(group => <li key={group.id}>
          <h3>{group.label}</h3>
          <Switch label="Chats can read this" checked={group.chat_readable}
            disabled={toggle.isPending} onChange={enabled => toggle.mutate({id: group.id, enabled})}/>
          <MemoryList memories={groups.get(group.id) ?? []} complete={memories.isSuccess && !memories.hasNextPage}/>
        </li>)}
        {categoryFilter === null && groups.has(null) && <li>
          <h3>Uncategorized</h3><MemoryList memories={groups.get(null) ?? []} complete={false}/>
        </li>}</ul>
        {memories.isFetchNextPageError && <p role="alert">More memories could not be loaded.</p>}
        {memories.hasNextPage && <Button variant="secondary" loading={memories.isFetchingNextPage}
          onClick={() => void memories.fetchNextPage()}>Load more memories</Button>}
        <form onSubmit={submitCategory}>
          <label htmlFor="memory-category-name">Category name</label>
          <input id="memory-category-name" className="v7-input" value={label} maxLength={100}
            onChange={event => setLabel(event.target.value)} required/>
          <Button type="submit" disabled={!label.trim() || addCategory.isPending}>Create category</Button>
          {addCategory.isError && <p role="alert">{addCategory.error.message}</p>}
        </form>
        <form onSubmit={submitMemory}>
          <label htmlFor="memory-title">Memory title</label>
          <input id="memory-title" className="v7-input" maxLength={160} value={title}
            onChange={event => setTitle(event.target.value)} required/>
          <label htmlFor="memory-body">Memory</label>
          <textarea id="memory-body" className="v7-input" rows={3} maxLength={8000} value={body}
            onChange={event => setBody(event.target.value)} required/>
          <label htmlFor="memory-category">Category</label>
          <select id="memory-category" className="v7-input" value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">Uncategorized</option>
            {categories.data.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
          <Button type="submit" disabled={!title.trim() || !body.trim() || addMemory.isPending}>Save memory</Button>
          {addMemory.isError && <p role="alert">{addMemory.error.message}</p>}
        </form>
      </>}
  </LifePanel>;
}

export default function Page() {
  return <LifeGate><LifeMemory/></LifeGate>;
}
