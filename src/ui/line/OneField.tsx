import {useId, useLayoutEffect, useRef, useState, type KeyboardEvent} from 'react';
import {Button} from './parts';
import {Sheet} from './Sheet';

export type OneFieldProps = {
  title: string;
  hint: string;
  value: string;
  note?: string;
  save?: string;
  max?: number;
  allowEmpty?: boolean;
  multiline?: boolean;
  onSave: (value: string) => void;
  onClose: () => void;
};

export function OneField({title, hint, value, note, save = 'Save', max, allowEmpty, multiline, onSave, onClose}: OneFieldProps) {
  const [draft, setDraft] = useState(value);
  const noteId = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const changed = value !== draft;
  const valid = draft.trim() !== value.trim() && (allowEmpty || draft.trim().length > 0)
    && (max === undefined || draft.length <= max);

  useLayoutEffect(() => {
    if (!area.current) return;
    area.current.style.height = 'auto';
    area.current.style.height = (area.current.scrollHeight + 4) + 'px';
  }, [draft]);

  const submit = () => { if (valid) onSave(draft.trim()); };
  const field = {
    'aria-label': title, 'aria-describedby': note ? noteId : undefined, 'data-v7-autofocus': 'true',
    className: 'ln-one-input', placeholder: hint, value: draft, maxLength: max,
    onFocus: (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (draft === value) event.currentTarget.select();
    },
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(event.currentTarget.value),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || (multiline && event.shiftKey)) return;
      event.preventDefault();
      submit();
    },
  };

  return <Sheet open className="ln-one" title={title} dirty={changed} onClose={onClose}
    footer={<Button onClick={submit} disabled={!valid}>{save}</Button>}>
    {multiline ? <textarea {...field} rows={1} ref={area}/> : <input {...field}/>}
    {note && <p id={noteId} className="ln-sub">{note}</p>}
  </Sheet>;
}
