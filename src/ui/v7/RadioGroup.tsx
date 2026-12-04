import {useRef, type ButtonHTMLAttributes, type HTMLAttributes, type KeyboardEvent} from 'react';

export function rovingDestination(index: number, key: string, count: number): number | null {
  if (count < 1) return null;
  switch (key) {
    case 'Home': return 0;
    case 'End': return count - 1;
    case 'ArrowRight':
    case 'ArrowDown': return (index + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp': return (index + count - 1) % count;
    default: return null;
  }
}

/** Focus the next enabled member and return its index for automatic activation. */
export function moveRovingFocus<T extends HTMLButtonElement | HTMLInputElement>(event: KeyboardEvent<T>, members: readonly (T | null)[]) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return null;
  const enabled = members.filter((member): member is T => !!member && !member.disabled);
  const current = enabled.indexOf(event.currentTarget);
  if (current < 0) return null;
  const destination = rovingDestination(current, event.key, enabled.length);
  if (destination === null) return null;
  event.preventDefault();
  const next = enabled[destination];
  next.focus();
  return members.indexOf(next);
}

type Value = string | number | null;
type Option<T> = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'onKeyDown' | 'value'> & {value: T};
type GroupProps<T> = Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> & {
  label: string;
  options: readonly Option<T>[];
  value: T | undefined;
  onChange: (value: T) => void;
  /** A staged choice can commit on Space, Enter or click after arrows update the draft. */
  onActivate?: (value: T) => void;
};

export function RadioGroup<T extends Value>({label, options, value, onChange, onActivate = onChange, ...props}: GroupProps<T>) {
  const members = useRef<(HTMLButtonElement | null)[]>([]);
  const unavailable = props['aria-disabled'] === true || props['aria-disabled'] === 'true';
  const selected = options.findIndex(option => option.value === value && !option.disabled);
  const tabStop = selected < 0 ? options.findIndex(option => !option.disabled) : selected;
  if (!options.length) return null;
  return <div {...props} role="radiogroup" aria-label={label}>
    {options.map(({value: option, ...button}, index) => <button
      {...button} key={String(option)} ref={node => { members.current[index] = node; }}
      type="button" role="radio" aria-checked={option === value} tabIndex={index === tabStop ? 0 : -1}
      onClick={() => { if (!unavailable) onActivate(option); }} onKeyDown={event => {
        if (unavailable) return;
        const next = moveRovingFocus(event, members.current);
        // A controlled save may not have rendered its new value yet. Moving
        // back from a different focused option must still select the target.
        if (next !== null && (next !== index || options[next].value !== value)) onChange(options[next].value);
      }}/>)}
  </div>;
}
