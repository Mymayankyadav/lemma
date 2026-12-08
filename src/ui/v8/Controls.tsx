import {Check} from 'lucide-react';
import {useId, type ComponentProps, type ReactNode} from 'react';
import './components.css';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'aria-label' | 'aria-pressed'> {
  label: string;
  pressed?: boolean;
}

export function IconButton({label, pressed, children, className = '', type = 'button', ...props}: IconButtonProps) {
  return <button {...props} type={type} className={`v8-control v8-icon-button ${className}`.trim()}
    aria-label={label} aria-pressed={pressed}>
    <span className="v8-icon" aria-hidden="true">{children}</span>
  </button>;
}

export interface BooleanControlProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

export function Switch({label, checked, onChange, disabled}: BooleanControlProps) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
    className="v8-control v8-switch" onClick={() => onChange(!checked)}>
    <span>{label}</span>
    <span className="v8-switch-state" aria-hidden="true">
      {checked ? 'On' : 'Off'}
      <span className="v8-switch-track"><span /></span>
    </span>
  </button>;
}

export function Checkbox({label, checked, onChange, disabled}: BooleanControlProps) {
  return <label className="v8-control v8-checkbox">
    <input className="v8-control-input" type="checkbox" checked={checked} disabled={disabled}
      onChange={event => onChange(event.currentTarget.checked)} />
    <span className="v8-checkbox-mark" aria-hidden="true"><Check size={14} /></span>
    <span>{label}</span>
  </label>;
}

export interface ChipProps extends Omit<ComponentProps<'button'>, 'aria-pressed'> {
  selected?: boolean;
}

export function Chip({selected, children, className = '', type = 'button', ...props}: ChipProps) {
  return <button {...props} type={type} className={`v8-control v8-chip ${className}`.trim()} aria-pressed={selected}>
    {children}
  </button>;
}

export interface Segment<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string> {
  label: string;
  options: readonly Segment<T>[];
  value: T;
  onChange: (value: T) => void;
}

export function Segmented<T extends string>({label, options, value, onChange}: SegmentedProps<T>) {
  const name = useId();
  return <div className="v8-segmented" role="radiogroup" aria-label={label}>
    {options.map(option => <label key={option.value} className="v8-control v8-segment">
      <input className="v8-control-input" type="radio" name={name} value={option.value}
        checked={value === option.value} disabled={option.disabled} onChange={() => onChange(option.value)} />
      <span>{option.label}</span>
    </label>)}
  </div>;
}
