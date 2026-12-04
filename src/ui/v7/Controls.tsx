import {useId,type ButtonHTMLAttributes,type InputHTMLAttributes,type ReactNode} from 'react';
import {Check,CircleX,LoaderCircle,Minus} from 'lucide-react';
import {InfoTip} from './InfoTip';
import './components.css';
import './motion.css';

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "large" | "medium" | "small";
export function Button({
  variant = "secondary",
  small = false,
  size = small ? "small" : "medium",
  loading = false,
  destructive = false,
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  small?: boolean;
  loading?: boolean;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      data-v7-state="button"
      data-v7-button-size={size}
      disabled={props.disabled || loading}
      aria-busy={loading || undefined}
      aria-label={
        props["aria-label"] ??
        (loading && typeof children === "string" ? children : undefined)
      }
      className={`v7-button v7-${variant} ${size === "small" ? "v7-small" : ""} ${destructive ? "v7-danger" : ""} ${className}`}
    >
      <span className="v7-button-label">{children}</span>
      <span className="v7-button-progress" aria-hidden="true">
        {loading && <LoaderCircle className="v7-spinner" aria-hidden="true" />}
      </span>
    </button>
  );
}
export function IconButton({
  label,
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
        type="button"
      {...props}
      data-v7-state="icon"
      aria-label={label}
      title={props.title ?? label}
      className={`v7-icon-button ${className}`.trim()}
    >
      {children}
    </button>
  );
}
export function Field({
  label,
  error,
  id,
  className = "",
  hint,
  optional = false,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string; optional?: boolean }) {
  const auto = useId(),
    fieldId = id ?? auto;
  return (
    <div className="v7-field-group">
      {/* KC19: "Optional" is a Supporting-style suffix, not part of the label's words. */}
      <label htmlFor={fieldId}>{label}{optional && <> <span className="v7-field-optional">· Optional</span></>}</label>
      <input
        {...props}
        id={fieldId}
        className={`v7-field ${className}`}
        data-v7-autofocus={props.autoFocus || undefined}
        aria-invalid={!!error}
        aria-describedby={
          error ? `${fieldId}-error` : props.readOnly ? `${fieldId}-readonly` : hint ? `${fieldId}-hint` : props["aria-describedby"]
        }
      />
      {hint && !error && <p id={`${fieldId}-hint`} className="v7-field-hint">{hint}</p>}
      {props.readOnly && (
        <p id={`${fieldId}-readonly`} className="v7-readonly-note">
          Read only · Changes are unavailable here
        </p>
      )}
      {error && (
        <p id={`${fieldId}-error`} className="v7-error">
          <CircleX aria-hidden="true" />
          {error}
        </p>
      )}
    </div>
  );
}
export function Switch({
  label,
  checked,
  onChange,
  disabled = false,
  info,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  /** N220: a short explanation behind an (i) beside the label, instead of a paragraph under the switch. */
  info?: ReactNode;
}) {
  const switchId = useId();
  if (info) return (
    <div className="v7-switch-choice v7-switch-with-info">
      <span className="v7-switch-text"><label htmlFor={switchId}>{label}</label><InfoTip label={label}>{info}</InfoTip></span>
      <input
        id={switchId}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="v7-switch-visual" aria-hidden="true"><span>{checked?<Check/>:<Minus/>}</span></span>
    </div>
  );
  return (
    <label className="v7-switch-choice">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="v7-switch-visual" aria-hidden="true"><span>{checked?<Check/>:<Minus/>}</span></span>
    </label>
  );
}
