import type { ComponentProps } from 'react';
import { isFlagOn } from '../../flags';
import { Field } from '../../ui/v7/components';

/** Keep native constraints while requesting the keyboard used by each numeric field. */
export function MoneyField(props: ComponentProps<typeof Field>) {
  const numeric = isFlagOn('v8Look') && props.type === 'number';
  return <Field {...props} className={numeric ? `v8-money-number ${props.className ?? ''}`.trim() : props.className}
    inputMode={props.inputMode ?? (numeric ? props.step && String(props.step) !== '1' ? 'decimal' : 'numeric' : undefined)}/>;
}
