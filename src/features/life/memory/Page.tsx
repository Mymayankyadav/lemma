import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useState, type FormEvent} from 'react';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {HubHeader} from '../../../app/v7/PageHeaders';
import NotFoundV7 from '../../../app/v7/NotFoundV7';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {Button, Switch} from '../../../ui/v7/components';
import {LifeTabs} from '../web/Page';
import {createCategory, createMemory, loadMemories, setChatAccess, type Memory} from './memories';

function MemoryList({memories}: {memories: Memory[]}) {
  return memories.length ? <ul>{memories.map(memory => <li key={memory.id}>
    <strong>{memory.title}</strong><p className="life-data-copy">{memory.body}</p>
  </li>)}</ul> : <p>No memories in this category.</p>;
}

function LifeMemory() {
  const demo = getMode() === 'demo';
  const cache = useQueryClient();
  const key = ['life-memories', demo] as const;
  const query = useQuery({queryKey: key, queryFn: () => loadMemories(demo)});
  const refresh = () => cache.invalidateQueries({queryKey: key});
  const toggle = useMutation({mutationFn: ({id, enabled}: {id: string; enabled: boolean}) => setChatAccess(demo, id, enabled), onSuccess: refresh});
  const addCategory = useMutation({mutationFn: (label: string) => createCategory(demo, label), onSuccess: refresh});
  const addMemory = useMutation({mutationFn: (memory: Omit<Memory, 'id'>) => createMemory(demo, memory), onSuccess: refresh});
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

  return <main id="main-content" className="v7-page">
    <HubHeader title="Life · Memory"/>
    <section className="life-data-panel" aria-label="Memories">
      <LifeTabs page="memory"/>
      <h2>Memories</h2>
      {query.isPending && <p role="status">Loading memories…</p>}
      {query.isError && <p role="alert">Memories could not be loaded. <Button onClick={() => void query.refetch()}>Retry</Button></p>}
      {toggle.isError && <p role="alert">{toggle.error.message}</p>}
      {query.data && <>
        <ul className="life-data-list">{query.data.categories.map(group => <li key={group.id}>
          <h3>{group.label}</h3>
          <Switch label="Chats can read this" checked={group.chat_readable}
            disabled={toggle.isPending} onChange={enabled => toggle.mutate({id: group.id, enabled})}/>
          <MemoryList memories={query.data.memories.filter(memory => memory.category_id === group.id)}/>
        </li>)}
        {query.data.memories.some(memory => !memory.category_id) && <li>
          <h3>Uncategorized</h3><MemoryList memories={query.data.memories.filter(memory => !memory.category_id)}/>
        </li>}</ul>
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
            {query.data.categories.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
          <Button type="submit" disabled={!title.trim() || !body.trim() || addMemory.isPending}>Save memory</Button>
          {addMemory.isError && <p role="alert">{addMemory.error.message}</p>}
        </form>
      </>}
    </section>
  </main>;
}

export default function Page() {
  useSurfaceBeta();
  return isFlagOn('life') ? <LifeMemory/> : <NotFoundV7/>;
}
