import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useState, type FormEvent} from 'react';
import {getMode} from '../../../data/mode';
import {Button, Switch} from '../../../ui/v7/components';
import {LifeGate, LifePanel} from '../Layout';
import {MemoryProposals} from './Proposals';
import {createCategory, createMemory, loadCategories, loadMemories, MEMORY_PAGE_SIZE, setChatAccess, type Memory} from './memories';

function MemoryList({memories, complete}: {memories: Memory[]; complete: boolean}) {
  return memories.length ? <ul>{memories.map(memory => <li key={memory.id}>
    <strong>{memory.title}</strong><small>{memory.source_label ?? 'Saved in Lemma'}</small>
    <p className="life-data-copy">{memory.body}</p>
  </li>)}</ul> : complete && <p>No memories in this category.</p>;
}

function LifeMemory() {
  const demo = getMode() === 'demo';
  const cache = useQueryClient();
  const memoryKey = ['life-memories', demo] as const;
  const categoryKey = ['life-memory-categories', demo] as const;
  const categories = useQuery({queryKey: categoryKey, queryFn: () => loadCategories(demo)});
  const memories = useInfiniteQuery({queryKey: memoryKey, initialPageParam: 0,
    queryFn: ({pageParam}) => loadMemories(demo, pageParam),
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

  function submitCategory(event: FormEvent) {
    event.preventDefault();
    if (label.trim()) addCategory.mutate(label.trim(), {onSuccess: () => setLabel('')});
  }
  function submitMemory(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || !body.trim()) return;
    addMemory.mutate({title: title.trim(), body: body.trim(), category_id: category || null},
      {onSuccess: () => {setTitle(''); setBody('');}});
  }

  return <LifePanel page="memory" label="Memories">
      <MemoryProposals demo={demo}/>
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
