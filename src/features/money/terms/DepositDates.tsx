import { useRef, useState } from 'react';
import type { MoneyAccrualAccount } from '../../../data/money/accrual-inputs';
import { ratePpm, type ProductRule } from '../../../data/money/terms';
import { makeMoneyCommand } from '../../../data/money/value';
import { Button } from '../../../ui/v7/components';
import { useMoneyAction } from '../actions';
import { MoneyError } from '../components';
import { formText, SelectField } from '../forms';
import { moneyDate, parseRupees } from '../format';
import { MoneyField as Field } from '../MoneyField';

// A deposit often matures in another year.
const dated = (on: string) => moneyDate(on) + ' ' + on.slice(0, 4);

/** The deposit's own dates, principal and rate, as its receipt states them. The product terms hold none of these. */
export function DepositDates({ deposit, principalMinor, rule }: {
  deposit: MoneyAccrualAccount; principalMinor: number | null; rule?: ProductRule;
}) {
  const { terms } = deposit;
  const [open, setOpen] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const action = useMoneyAction();
  const rate = terms ? Number((terms.annualRate * 100).toFixed(4)) : rule?.slabs.length === 1 ? rule.slabs[0].ratePpm / 10000 : undefined;
  async function save() {
    const node = form.current!;
    if (!node.reportValidity()) return;
    const fields = new FormData(node);
    const startedOn = formText(fields, 'startedOn'), maturityOn = formText(fields, 'maturityOn');
    const principal = parseRupees(formText(fields, 'principal'));
    let annualRate = '';
    try { annualRate = String(ratePpm(formText(fields, 'rate')) / 1_000_000); } catch { /* reported below */ }
    if (!annualRate || !principal || principal < 0 || maturityOn <= startedOn) {
      action.setError('Enter dated deposit terms and a positive principal.'); return;
    }
    const receipt = await action.doCommand(makeMoneyCommand('money_interest_rules', terms ? 'update' : 'create', {
      accountId: deposit.id, annualRate, compounding: formText(fields, 'compounding'), dayCount: formText(fields, 'dayCount'),
      startedOn, maturityOn, principalMinor: principal,
    }, terms?.id, terms?.version), { label: 'Deposit terms saved' });
    if (receipt) setOpen(false);
  }
  return <section className="v7-card money-stack">
    <h3>Deposit dates</h3>
    <p>{terms ? 'From ' + dated(terms.startedOn) + ' · Maturity ' + dated(terms.maturityOn) : 'Add the maturity date from your deposit receipt.'}</p>
    {!open ? <Button onClick={() => { action.setError(null); setOpen(true); }}>{terms ? 'Edit deposit dates' : 'Add deposit dates'}</Button> :
      <form className="money-form" ref={form} onSubmit={event => event.preventDefault()}>
        <Field label="Deposit start date" name="startedOn" type="date" required defaultValue={terms?.startedOn ?? deposit.openedOn ?? undefined}/>
        <Field label="Maturity date" name="maturityOn" type="date" required defaultValue={terms?.maturityOn}/>
        <Field label="Deposit principal (₹)" name="principal" inputMode="decimal" required
          defaultValue={(terms?.principalMinor ?? principalMinor ?? 0) > 0 ? (terms?.principalMinor ?? principalMinor!) / 100 : undefined}/>
        <Field label="Annual interest rate (%)" name="rate" inputMode="decimal" required defaultValue={rate}/>
        <SelectField label="Compounding" name="compounding" defaultValue={terms?.compounding ?? 'quarterly'}>
          <option value="simple">Simple interest</option><option value="annual">Yearly</option>
          <option value="quarterly">Quarterly</option><option value="monthly">Monthly</option>
        </SelectField>
        <SelectField label="Day count" name="dayCount" defaultValue={terms?.dayCount ?? rule?.dayCount.replace('/', '_')}>
          <option value="actual_365">Actual / 365</option><option value="actual_366">Actual / 366</option><option value="actual_actual">Actual / actual</option>
        </SelectField>
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button type="button" disabled={action.busy} onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="button" loading={action.busy} onClick={() => void save()}>Save deposit dates</Button></div>
      </form>}
  </section>;
}
