import {useId, useState} from 'react';
import {Sheet} from '../../../ui/v8';
import {type Category} from './memories';

export type EditedMemory = {title: string; body: string; categoryId: string | null};

export function MemoryEditor({heading, action, initial, disabled, categories, onClose, onSave, returnTarget}: {
  heading: string; action: string; initial: EditedMemory; disabled: boolean; categories: Category[];
  onClose: () => void; onSave: (edit: EditedMemory) => void; returnTarget?: () => HTMLElement | null;
}) {
  const form = useId();
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);
  const [categoryId, setCategoryId] = useState(initial.categoryId ?? '');
  const category = categories.find(item => item.id === categoryId);
  const titleTooLong = Array.from(title.trim()).length > 160;
  const bodyTooLong = Array.from(body.trim()).length > 8000;
  const canSave = !disabled && !!title.trim() && !!body.trim() && !titleTooLong && !bodyTooLong;

  function save() {
    if (canSave) onSave({title: title.trim(), body: body === initial.body ? body : body.trim(), categoryId: categoryId || null});
  }

  return <Sheet open title={heading} onClose={onClose} returnTarget={returnTarget} initialDetent="half"
    primary={{label: action, onClick: save, disabled: !canSave}}>
    <form className="life-memory-form" onSubmit={event => {event.preventDefault(); save();}}>
      <label htmlFor={`${form}-title`}>Title</label>
      <input id={`${form}-title`} className="v7-input" required value={title} aria-invalid={titleTooLong || undefined}
        aria-describedby={titleTooLong ? `${form}-title-limit` : undefined} onChange={event => setTitle(event.target.value)}/>
      {titleTooLong && <p id={`${form}-title-limit`}>Use 160 characters or fewer for the title.</p>}
      <label htmlFor={`${form}-body`}>What to remember</label>
      <textarea id={`${form}-body`} className="v7-input" rows={4} required value={body} aria-invalid={bodyTooLong || undefined}
        aria-describedby={bodyTooLong ? `${form}-body-limit` : undefined} onChange={event => setBody(event.target.value)}/>
      {bodyTooLong && <p id={`${form}-body-limit`}>Use 8,000 characters or fewer for the memory.</p>}
      <label htmlFor={`${form}-category`}>Category</label>
      <select id={`${form}-category`} className="v7-input" value={categoryId} onChange={event => setCategoryId(event.target.value)}>
        <option value="">Uncategorized</option>
        {categoryId && !category && <option value={categoryId}>Current category</option>}
        {categories.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
      <p>{categoryId && !category ? 'Category access is unavailable.'
        : category?.chat_readable ? 'Chats you allow can read this memory.' : 'Visible to you.'}</p>
    </form>
  </Sheet>;
}
