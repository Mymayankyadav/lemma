import {BookOpen, CircleHelp, Lock, NotebookText, Pencil, Trash2} from 'lucide-react';
import {useEffect, useRef, useState, type PointerEvent} from 'react';
import {ListRow, useUndo} from '../../../ui/v8';
import {LifeStatus} from '../LifeStates';
import {useLifeStoredUndo} from '../storedUndo';
import {MemoryEditor} from './Editor';
import {applySavedMemoryChange, type Category, type Memory} from './memories';

function SavedMemoryRow({memory, chatReadable, disabled, edit, remove}: {
  memory: Memory; chatReadable: boolean | undefined; disabled: boolean;
  edit: (trigger: HTMLElement | null) => void; remove: () => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  const press = useRef<{pointerId: number; x: number; y: number; timer: number} | null>(null);
  const opened = useRef(false);

  function cancelPress() {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  }

  useEffect(() => cancelPress, []);

  function openMenu() {
    opened.current = true;
    row.current?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.click();
  }

  function startPress(event: PointerEvent<HTMLLIElement>) {
    if (!event.isPrimary || event.button !== 0 || disabled ||
      !(event.target instanceof Element) || !event.target.closest('button.v8-list-main')) return;
    cancelPress();
    opened.current = false;
    press.current = {pointerId: event.pointerId, x: event.clientX, y: event.clientY, timer: window.setTimeout(openMenu, 500)};
  }

  function movePress(event: PointerEvent<HTMLLIElement>) {
    const point = press.current;
    if (point?.pointerId === event.pointerId && Math.hypot(event.clientX - point.x, event.clientY - point.y) > 8) cancelPress();
  }

  const openEditor = () => edit(row.current?.querySelector('button.v8-list-main') ?? null);
  return <li ref={row} onPointerDown={startPress} onPointerMove={movePress} onPointerUp={cancelPress}
    onPointerLeave={cancelPress} onPointerCancel={cancelPress} onContextMenu={event => {
      if (disabled || !(event.target instanceof Element) || !event.target.closest('button.v8-list-main')) return;
      event.preventDefault();
      cancelPress();
      openMenu();
    }} onClickCapture={event => {
      if (opened.current && event.detail > 0 && event.target instanceof Element && event.target.closest('button.v8-list-main')) {
        opened.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
    <ListRow title={memory.title} leading={<NotebookText/>} onOpen={disabled ? undefined : openEditor} subtitle={<>
      <span className="life-data-copy life-memory-body">{memory.body}</span>
      <LifeStatus icon={chatReadable === undefined ? CircleHelp : chatReadable ? BookOpen : Lock}>
        {chatReadable === undefined ? 'Chat access unavailable' : chatReadable ? 'Chats can read this' : 'Only you'}
      </LifeStatus>
      {memory.source_label && <span className="life-memory-source">{memory.source_label}</span>}
    </>} actions={[
      {label: 'Edit memory', icon: <Pencil/>, disabled, onClick: openEditor},
      {label: 'Delete memory', icon: <Trash2/>, disabled, destructive: true, onClick: remove},
    ]}/>
  </li>;
}

export function SavedMemories({memories, chatReadable, demo, offline, categories}: {
  memories: Memory[]; chatReadable: boolean | undefined; demo: boolean; offline: boolean; categories: Category[];
}) {
  const runUndo = useUndo();
  const {busy, operation} = useLifeStoredUndo(demo, ['life-memories', demo]);
  const [editor, setEditor] = useState<{memory: Memory; trigger: HTMLElement | null} | null>(null);
  const disabled = offline || busy;

  return <>
    <ul className="life-v8-card-list life-v8-rows">{memories.map(memory => <SavedMemoryRow key={memory.id} memory={memory}
      chatReadable={chatReadable} disabled={disabled} edit={trigger => setEditor({memory, trigger})}
      remove={() => runUndo(operation('Memory deleted', () => applySavedMemoryChange(demo, memory, {type: 'delete'}), 'memory:' + memory.id))}/>)}</ul>
    {editor && <MemoryEditor heading="Edit memory" action="Save changes" disabled={disabled} categories={categories}
      initial={{title: editor.memory.title, body: editor.memory.body, categoryId: editor.memory.category_id}}
      returnTarget={() => editor.trigger?.isConnected ? editor.trigger : document.getElementById('life-saved-memory')}
      onClose={() => setEditor(null)} onSave={edit => {
        setEditor(null);
        runUndo(operation('Memory updated', () => applySavedMemoryChange(demo, editor.memory, {type: 'edit', ...edit}), 'memory:' + editor.memory.id));
      }}/>}
  </>;
}
