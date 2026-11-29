import { CircleDollarSign } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { projectInterestAccount, type InterestProjectionResult } from '../../../supabase/functions/_shared/money/accruals';
import type { Account, MoneySnapshot } from '../../data/money/contract';
import { moneyToday } from '../../data/money/value';
import { Button, Field, Sheet } from '../../ui/v7/components';
import { Amount, Grade, MoneyError, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { formText, SelectField } from './forms';
import { moneyDate, parseRupees } from './format';

function nextYear(on: string) {
  const date = new Date(`${on}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.toISOString().slice(0, 10);
}
function monthsIn(from: string, through: string) {
  const [a, b] = from.split('-').map(Number), [c, d] = through.split('-').map(Number);
  const start = a * 12 + b - 1, end = c * 12 + d - 1;
  return Array.from({ length: end - start + 1 }, (_, index) => {
    const value = start + index;
    return `${Math.floor(value / 12)}-${String(value % 12 + 1).padStart(2, '0')}`;
  });
}

export function Interest({ account, snapshot }: { account: Account; snapshot: MoneySnapshot }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<InterestProjectionResult | null>(null), [error, setError] = useState('');
  const { hidden } = useMoneyPrivacy();
  const today = snapshot.mode === 'demo' ? snapshot.asOf.slice(0, 10) : moneyToday(snapshot.settings.timeZone);
  const projectedKind = account.kind === 'ppf' || account.kind === 'epf' || account.kind === 'fd' ? account.kind : null;
  const entries = snapshot.entries.filter(entry => entry.accountId === account.id && entry.kind === 'income' && entry.status === 'posted' && /\binterest\b/i.test(entry.merchantText));
  if (!projectedKind && !entries.length) return null;
  function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const from = formText(fields, 'from'), through = formText(fields, 'through'), asOf = today;
    const rateText = formText(fields, 'rate'), rate = Number(rateText), source = formText(fields, 'source');
    if (!projectedKind || !from || !through || from > today || from > through || !rateText || !Number.isFinite(rate) || rate < 0 || rate > 50 || !source ||
      Date.parse(through) - Date.parse(from) > 15 * 365 * 86_400_000) { setError('Check the dates, annual rate and source. Choose a period of up to 15 years.'); return; }
    const openingMinor = parseRupees(formText(fields, 'principal'));
    const employerEpfMinor = projectedKind === 'epf' ? parseRupees(formText(fields, 'employer')) : null;
    if (openingMinor == null || openingMinor < 0 || (projectedKind === 'epf' && (employerEpfMinor == null || employerEpfMinor < 0))) { setError('Enter non-negative balances from your account evidence.'); return; }
    if (projectedKind !== 'fd' && !formText(fields, 'constant')) { setError('Confirm the balance assumption for the projection.'); return; }
    const posted = entries.map(entry => ({ on: entry.valueOn, amountMinor: entry.amountMinor, source: entry.grade === 'confirmed' ? 'Confirmed ledger entry' : 'Ledger entry you recorded' }));
    const common = { from, through, asOf, posted };
    const rates = [{ from, until: through, annualRate: rate / 100, source }];
    try {
      const value = projectedKind === 'fd' ? projectInterestAccount({ kind: 'fd', ...common, principalMinor: openingMinor,
        annualRate: rate / 100, compoundsPerYear: Number(formText(fields, 'frequency')), termsSource: source })
        : projectedKind === 'ppf' ? projectInterestAccount({ kind: 'ppf', ...common, openingMinor, movements: [], rates })
        : projectInterestAccount({ kind: 'epf', ...common, rates,
          balances: monthsIn(from, through).map(month => ({ month, employeeMinor: openingMinor, employerEpfMinor: employerEpfMinor! })) });
      setResult(value); setError(''); setOpen(false);
    } catch { setError('The interest calculation needs a valid source for this period.'); }
  }
  return <MoneySection title="Interest">
    <div className="v7-card money-list">
      {entries.slice(0, 10).map(entry => <MoneyRow key={entry.id} leading={<CircleDollarSign/>} title="Interest in ledger" meta={`${moneyDate(entry.valueOn)} · ${entry.grade === 'confirmed' ? 'Confirmed' : 'Recorded'}`}
        trailing={<Amount minor={entry.amountMinor} detail/>} to={`/money/spend/e/${entry.id}`}/>)}
      {!entries.length && <MoneyRow title="No interest credits recorded"/>}
      {result && <><MoneyRow title="Accrued estimate" trailing={<><Amount minor={result.accruedMinor}/><Grade grade={result.accruedMinor == null ? 'missing' : 'estimated'}/></>}/>
        <MoneyRow title="Projected interest" meta={`Through ${moneyDate(result.through)}`} trailing={<><Amount minor={result.projectedMinor}/><Grade grade={result.projectedMinor == null ? 'missing' : 'estimated'}/></>}/></>}
    </div>
    {result && <div className="v7-card money-stack"><p className="money-meta">Rate and term source <PrivateText>{result.sources.join(', ')}</PrivateText></p>
      {result.assumptions.map(assumption => <p className="money-meta" key={assumption}>{assumption}</p>)}{hidden && <ShowAmounts/>}</div>}
    {projectedKind && <Button onClick={() => { setError(''); setOpen(true); }}>Project interest</Button>}
    {open && projectedKind && <Sheet open title="Project interest" onClose={() => setOpen(false)} className="money-sheet">
      <form className="money-form" onSubmit={calculate}>
        <div className="money-form-columns"><Field name="from" label="Rate and balance start" type="date" defaultValue={`${today.slice(0, 7)}-01`} required/>
          <Field name="through" label={projectedKind === 'fd' ? 'Maturity date' : 'End of projection'} type="date" defaultValue={projectedKind === 'fd' ? nextYear(today) : `${today.slice(0, 4)}-12-31`} required/></div>
        <div className="money-form-columns"><Field name="principal" label={projectedKind === 'epf' ? 'Employee EPF balance (₹)' : projectedKind === 'fd' ? 'Deposit principal (₹)' : 'Opening balance (₹)'} inputMode="decimal" required/>
          {projectedKind === 'epf' && <Field name="employer" label="Employer EPF balance (₹)" inputMode="decimal" required/>}
          <Field name="rate" label="Annual interest rate (%)" type="number" min={0} max={50} step="0.01" required/></div>
        <Field name="source" label="Statement, deposit terms or rate notice" placeholder="e.g. Passbook dated 31 March" maxLength={120} required/>
        {projectedKind === 'fd' ? <SelectField label="Compounding" name="frequency" defaultValue="4"><option value="0">Simple interest</option><option value="1">Yearly</option>
          <option value="4">Quarterly</option><option value="12">Monthly</option></SelectField>
          : <label className="money-check"><input name="constant" type="checkbox" value="yes" required/> Assume the entered balances and rate stay the same</label>}
        {error && <MoneyError>{error}</MoneyError>}<Button type="submit" variant="primary">Calculate projection</Button>
      </form>
    </Sheet>}
  </MoneySection>;
}
