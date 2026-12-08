import { CalendarDays } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { clearMoneyCaptureDraft, readMoneyCaptureDraft, type MoneyCaptureRoute } from '../../data/money/capture';
import { isFlagOn } from '../../flags';
import { Dock } from '../../ui/v7/Dock';
import { Chip } from '../../ui/v8';
import { moneyDate } from './format';
import './transactions.css';

export function SelectField({ label, children, id, className, ...props }: ComponentProps<'select'> & { label: ReactNode }) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  return <div className="v7-field-group money-native-field"><label htmlFor={fieldId}>{label}</label>
    <select id={fieldId} className={className ? `v7-field ${className}` : 'v7-field'} {...props}>{children}</select>
  </div>;
}

export function TextareaField({ label, id, className, ...props }: ComponentProps<'textarea'> & { label: ReactNode }) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  return <div className="v7-field-group money-native-field"><label htmlFor={fieldId}>{label}</label>
    <textarea id={fieldId} className={className ? `v7-field ${className}` : 'v7-field'} {...props}/>
  </div>;
}

export function MoneyAmountField({ hint, ...props }: ComponentProps<'input'> & { hint?: string }) {
  const id = useId();
  return <div className="v7-field-group">
    <label htmlFor={id}>Amount <span className="v7-sr-only">(₹)</span></label>
    <div className="money-amount-control">
      <span className="money-amount-prefix" aria-hidden="true">₹</span>
      <input {...props} id={id} className="v7-field money-amount-input" data-v7-autofocus={props.autoFocus || undefined}
        aria-describedby={hint ? `${id}-hint` : undefined}/>
    </div>
    {hint && <p id={`${id}-hint`} className="v7-field-hint">{hint}</p>}
  </div>;
}

export function formText(form: FormData, name: string): string { return String(form.get(name) ?? '').trim(); }

export function shiftMoneyDay(on: string, days: number): string {
  const date = new Date(`${on}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function MoneyChoice({ selected, className = '', ...props }: ComponentProps<'button'> & { selected?: boolean }) {
  return <button type="button" className={`money-choice ${className}`} data-v7-state="chip" aria-pressed={selected} {...props}/>;
}

export function MoneyDateChoices({ label, name, today, value: controlled, defaultValue = '', onChange, min, max, optional = false, required = false, readOnly = false, v8 = false }: {
  label: string; name: string; today: string; value?: string; defaultValue?: string; onChange?: (value: string) => void;
  min?: string; max?: string; optional?: boolean; required?: boolean; readOnly?: boolean; v8?: boolean;
}) {
  const Choice = v8 ? Chip : MoneyChoice;
  const native = useRef<HTMLInputElement>(null), trigger = useRef<HTMLSpanElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);
  const [error, setError] = useState('');
  const feedback = useId();
  const value = controlled ?? selected ?? defaultValue;
  const yesterday = shiftMoneyDay(today, -1);
  const within = (date: string) => (!min || date >= min) && (!max || date <= max);
  const custom = Boolean(value && value !== today && value !== yesterday);
  useEffect(() => {
    const form = native.current?.form;
    const reset = () => { setSelected(null); setError(''); setFallback(false); };
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, [readOnly]);
  function choose(day: string, closePicker = true) {
    if (controlled === undefined) setSelected(day);
    onChange?.(day);
    setError('');
    if (closePicker) setFallback(false);
  }
  function pick() {
    try { if (native.current?.showPicker) { native.current.showPicker(); return; } } catch { /* Use the visible native control when a picker is unavailable. */ }
    setFallback(true);
  }
  useEffect(() => { if (fallback) native.current?.focus(); }, [fallback]);
  return <fieldset className="money-date-choices" aria-describedby={error ? feedback : undefined}>
    <legend>{label}{optional && ' (optional)'}</legend>
    {readOnly ? <><span>{moneyDate(value)}</span><input type="hidden" name={name} value={value}/></> : <div className="money-choices">
      {within(today) && <Choice selected={value === today} onClick={() => choose(today)}>Today</Choice>}
      {within(yesterday) && <Choice selected={value === yesterday} onClick={() => choose(yesterday)}>Yesterday</Choice>}
      <span ref={trigger} className="money-date-trigger">
        <Choice selected={custom} aria-label={custom ? `Change ${label.toLowerCase()}, ${moneyDate(value)}` : `Pick ${label.toLowerCase()}`} onClick={pick}>
          <CalendarDays size={15} aria-hidden="true"/>{custom ? moneyDate(value) : 'Pick…'}
        </Choice>
        <input ref={native} tabIndex={fallback ? undefined : -1} aria-hidden={fallback ? undefined : true} aria-label={`${label} picker`}
          className={fallback ? 'v7-field' : 'money-date-native'} type="date" name={name} min={min} max={max} value={value} required={required}
          onInvalid={event => {
            event.preventDefault();
            setError(event.currentTarget.validity.valueMissing ? 'Choose a date.' : 'Choose a date in the allowed range.');
            trigger.current?.querySelector('button')?.focus();
          }} onBlur={() => setFallback(false)} onChange={event => { const day = event.target.value; if (day || optional || !required) choose(day, !fallback); }}/>
      </span>
      {optional && value && <Choice onClick={() => choose('')}>Clear date</Choice>}
    </div>}
    {error && <p id={feedback} role="alert" className="money-error">{error}</p>}
  </fieldset>;
}

export function MoneyTaskAction({ children }: { children: ReactNode }) {
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const align = () => setKeyboardOffset(viewport.scale === 1
      ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0);
    align();
    viewport.addEventListener('resize', align);
    viewport.addEventListener('scroll', align);
    window.addEventListener('resize', align);
    return () => {
      viewport.removeEventListener('resize', align);
      viewport.removeEventListener('scroll', align);
      window.removeEventListener('resize', align);
    };
  }, []);
  const bottom = isFlagOn('v8Look') ? `max(${keyboardOffset}px, var(--dock-safe-area, 0px))` : keyboardOffset;
  return <Dock inset="edge" className="money-task-action" style={{ bottom }}><div>{children}</div></Dock>;
}

/** Read while rendering, then consume only after the destination has mounted. */
export function useMoneyCaptureDraft(route: MoneyCaptureRoute | null): string {
  const [draft] = useState(() => route ? readMoneyCaptureDraft(route) : null);
  useEffect(() => { clearMoneyCaptureDraft(draft); }, [draft]);
  return draft?.text ?? '';
}
