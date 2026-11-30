import { useEffect, useId, useState, type ComponentProps, type ReactNode } from 'react';
import { clearMoneyCaptureDraft, readMoneyCaptureDraft, type MoneyCaptureRoute } from '../../data/money/capture';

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

export function formText(form: FormData, name: string): string { return String(form.get(name) ?? '').trim(); }

/** Read while rendering, then consume only after the destination has mounted. */
export function useMoneyCaptureDraft(route: MoneyCaptureRoute | null): string {
  const [draft] = useState(() => route ? readMoneyCaptureDraft(route) : null);
  useEffect(() => { clearMoneyCaptureDraft(draft); }, [draft]);
  return draft?.text ?? '';
}
