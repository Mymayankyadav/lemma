import {Minus, Plus} from 'lucide-react';
import {useId, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {IconButton, ListRow, Switch} from '../../../ui/v8';
import './settings-controls.css';

export function SettingsGroup({title, children, note, id}: {title: string; children: ReactNode; note?: ReactNode; id?: string}) {
  return <section className="v8-settings-group" aria-label={title} data-setting-id={id}>
    <h2>{title}</h2>
    <div className="v8-settings-card">{children}{note && <p className="v8-settings-note">{note}</p>}</div>
  </section>;
}

export function SettingLink({id, label, value, leading, onOpen}: {
  id?: string; label: string; value?: string; leading?: ReactNode; onOpen: () => void;
}) {
  return <div className="v8-settings-link" data-setting-id={id}>
    <ListRow title={label} subtitle={value} leading={leading} onOpen={onOpen}/>
  </div>;
}

export function SettingSwitch({id, label, checked, disabled, onChange}: {
  id?: string; label: string; checked: boolean; disabled?: boolean; onChange: (next: boolean) => void;
}) {
  return <div data-setting-id={id}><Switch label={label} checked={checked} disabled={disabled} onChange={onChange}/></div>;
}

interface LabeledControl {
  id?: string;
  label: string;
  disabled?: boolean;
}

export function SettingStepper({id, label, value, min, max, step = 1, format = String, onChange, disabled}: LabeledControl & {
  value: number; min: number; max: number; step?: number; format?: (value: number) => string; onChange: (next: number) => void;
}) {
  const labelId = useId();
  const adjust = (direction: number) => onChange(Math.max(min, Math.min(max, Number((value + step * direction).toFixed(3)))));
  return <div className="v8-setting-field" role="group" aria-labelledby={labelId} data-setting-id={id}>
    <span id={labelId}>{label}</span>
    <div className="v8-setting-stepper">
      <IconButton label={`Decrease ${label}`} disabled={disabled || value <= min} onClick={() => adjust(-1)}><Minus/></IconButton>
      <output aria-labelledby={labelId}>{format(value)}</output>
      <IconButton label={`Increase ${label}`} disabled={disabled || value >= max} onClick={() => adjust(1)}><Plus/></IconButton>
    </div>
  </div>;
}

export function SettingSlider({id, label, value, min, max, step = 1, format = String, onChange, disabled}: LabeledControl & {
  value: number; min: number; max: number; step?: number; format?: (value: number) => string; onChange: (next: number) => void;
}) {
  return <label className="v8-setting-field" data-setting-id={id}>
    <span className="v8-setting-slider-label">{label}<output aria-hidden="true">{format(value)}</output></span>
    <input type="range" className="v8-control v8-setting-input" min={min} max={max} step={step} value={value}
      aria-label={label} aria-valuetext={format(value)} disabled={disabled} onChange={event => onChange(event.currentTarget.valueAsNumber)}/>
  </label>;
}

export function SettingSelect<T extends string | number>({id, label, value, options, disabled, onChange}: LabeledControl & {
  value: T; options: readonly {value: T; label: string}[]; onChange: (next: T) => void;
}) {
  return <label className="v8-setting-field" data-setting-id={id}>
    <span>{label}</span>
    <select className="v8-control v8-setting-input" value={String(value)} disabled={disabled} onChange={event => {
      const selected = options.find(option => String(option.value) === event.currentTarget.value);
      if (selected) onChange(selected.value);
    }}>
      {options.map(option => <option key={option.value} value={String(option.value)}>{option.label}</option>)}
    </select>
  </label>;
}

export const validSettingTime = (value: unknown): value is string => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

export function SettingTime({id, label, value, disabled, onChange}: LabeledControl & {
  value: string; onChange: (next: string) => void;
}) {
  return <label className="v8-setting-field" data-setting-id={id}>
    <span>{label}</span>
    <input className="v8-control v8-setting-input" type="time" value={value} disabled={disabled} onChange={event => {
      if (validSettingTime(event.currentTarget.value)) onChange(event.currentTarget.value);
    }}/>
  </label>;
}

/** Keep a text edit intact while the learner is typing. Commit on a pause, blur, or navigation. */
export function SettingText({id, label, value, disabled, multiline = false, maxLength, onSave}: LabeledControl & {
  value: string; multiline?: boolean; maxLength?: number; onSave: (next: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(false);
  const latest = useRef(onSave);
  latest.current = onSave;

  function flush() {
    window.clearTimeout(timer.current);
    const next = pending.current;
    if (next === null) return;
    pending.current = null;
    void latest.current(next).finally(() => {
      if (mounted.current && pending.current === null) setDraft(current => current === next ? null : current);
    });
  }

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; flush(); };
  }, []);

  function change(next: string) {
    pending.current = next;
    setDraft(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 450);
  }

  const common = {className: 'v8-control v8-setting-input', disabled, maxLength, onBlur: flush, value: draft ?? value};
  return <label className="v8-setting-field" data-setting-id={id}>
    <span>{label}</span>
    {multiline ? <textarea {...common} rows={4} onChange={event => change(event.currentTarget.value)}/> :
      <input {...common} type="text" onChange={event => change(event.currentTarget.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); flush(); } }}/>}
  </label>;
}
