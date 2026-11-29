import type { ComponentProps, ReactNode } from 'react';

export function SelectField({ label, children, ...props }: ComponentProps<'select'> & { label: ReactNode }) {
  return <label className="money-native-field">{label}<select className="v7-field" {...props}>{children}</select></label>;
}

export function TextareaField({ label, ...props }: ComponentProps<'textarea'> & { label: ReactNode }) {
  return <label className="money-native-field">{label}<textarea className="v7-field" {...props}/></label>;
}

export function formText(form: FormData, name: string): string { return String(form.get(name) ?? '').trim(); }
