import { CheckTerms } from './terms/CheckTerms';
import { isFlagOn } from '../../flags';
import { CircleDollarSign } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { projectInterestAccount, type DatedRate, type InterestProjectionResult } from '../../../supabase/functions/_shared/money/accruals';
import { authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneyAccrualInputs, MoneyAccrualAccount } from '../../data/money/accrual-inputs';
import type { Account, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Sheet } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { Amount, Grade, MoneyError, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { MoneyDateChoices, formText, SelectField } from './forms';
import { moneyViewDate, moneyDate, parseRupees } from './format';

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

const compounding = { simple: 0, annual: 1, quarterly: 4, monthly: 12 } as const;
const civilEnd = (year: number, followingMonth: number) => new Date(Date.UTC(year, followingMonth, 0)).toISOString().slice(0, 10);
const monthEnd = (on: string) => civilEnd(Number(on.slice(0, 4)), Number(on.slice(5, 7)));

function datedRates(data: MoneyAccrualInputs, kind: 'ppf' | 'epf'): DatedRate[] {
  return data.rates.filter(item => item.kind === kind).map(item => {
    const year = Number(item.on.slice(0, 4)), month = Number(item.on.slice(5, 7));
    const until = kind === 'ppf' ? civilEnd(year, Math.ceil(month / 3) * 3) : civilEnd(year + (month >= 4 ? 1 : 0), 3);
    return { from: item.on, until, annualRate: item.rate, source: item.source };
  });
}

function ledgerCovered(account: MoneyAccrualAccount) {
  const closing = account.movements.reduce((sum, row) => sum + row.amountMinor, account.openingMinor);
  return account.movementsComplete && account.balanceMinor !== null && Number.isSafeInteger(closing) &&
    closing === account.balanceMinor && account.grade !== 'missing' && account.grade !== 'stale';
}

function sourceProjection(data: MoneyAccrualInputs, account: MoneyAccrualAccount): InterestProjectionResult | null {
  try {
    const asOf = data.asOfOn;
    const posted = account.posted;
    const terms = account.terms;
    if (account.kind === 'fd' && terms && terms.startedOn <= asOf) {
      return projectInterestAccount({ kind: 'fd', from: terms.startedOn, asOf, through: terms.maturityOn,
        principalMinor: terms.principalMinor, annualRate: terms.annualRate, compoundsPerYear: compounding[terms.compounding],
        dayCount: terms.dayCount, termsSource: 'Deposit terms you recorded', posted });
    }
    if (account.kind === 'ppf' && ledgerCovered(account)) {
      const rates = datedRates(data, 'ppf');
      const through = rates.filter(rate => rate.from <= asOf && rate.until && rate.until >= asOf).at(-1)?.until;
      if (!through) return null;
      const from = account.openedOn && account.openedOn > data.fromOn ? account.openedOn.slice(0, 7) + '-01' : data.fromOn;
      return projectInterestAccount({ kind: 'ppf', from, asOf, through, openingMinor: account.openingMinor,
        movements: account.movements, rates, posted });
    }
    const passbook = account.epfPassbook;
    if (account.kind === 'epf' && passbook?.months.length) {
      const balances = [...passbook.months].sort((a, b) => a.month.localeCompare(b.month)).map(row => ({
        month: row.month, employeeMinor: row.employeeClosingMinor, employerEpfMinor: row.employerClosingMinor, epsMinor: row.epsMinor,
      }));
      const through = monthEnd(balances.at(-1)!.month + '-01');
      if (through > asOf) return null;
      return projectInterestAccount({ kind: 'epf', from: balances[0].month + '-01', asOf, through,
        balances, rates: datedRates(data, 'epf'), posted });
    }
  } catch { return null; }
  return null;
}

export function Interest({ account, snapshot }: { account: Account; snapshot: MoneySnapshot }) {
  const [open, setOpen] = useState(false);
  const action = useMoneyAction();
  const [ledgerRate, setLedgerRate] = useState(false);
  const [result, setResult] = useState<InterestProjectionResult | null>(null), [error, setError] = useState('');
  const { hidden } = useMoneyPrivacy();
  const today = moneyViewDate(snapshot);
  const projectedKind = account.kind === 'ppf' || account.kind === 'epf' || account.kind === 'fd' ? account.kind : account.kind === 'bank' && account.liquidity === 'instant' ? 'savings' : null;
  const checksTerms = isFlagOn('money') && isFlagOn('moneyTerms') && ['bank', 'fd', 'rd'].includes(account.kind);
  const evidence = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'accrual-inputs'],
    queryFn: () => getMoneyApi().accrualInputs(), enabled: checksTerms || !!projectedKind, retry: false });
  const accrued = evidence.data?.accounts.find(row => row.id === account.id);
  const covered = accrued?.kind === 'savings' && ledgerCovered(accrued);
  const sourced = useMemo(() => evidence.data && accrued ? sourceProjection(evidence.data, accrued) : null, [evidence.data, accrued]);
  const entries = snapshot.entries.filter(entry => entry.accountId === account.id && entry.kind === 'income' && entry.status === 'posted' && /\binterest\b/i.test(entry.merchantText));
  if (checksTerms) return <CheckTerms account={account} snapshot={snapshot} data={evidence.data}/>;
  if (!projectedKind && !entries.length) return null;
  const displayed = result ?? sourced;
  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const from = formText(fields, 'from'), through = formText(fields, 'through'), asOf = today;
    const rateText = formText(fields, 'rate'), rate = Number(rateText), source = formText(fields, 'source');
    if (!projectedKind || !from || !through || from > today || from > through || !rateText || !Number.isFinite(rate) || rate < 0 || rate > 50 || !source ||
      Date.parse(through) - Date.parse(from) > 15 * 365 * 86_400_000) { setError('Check the dates, annual rate and source. Choose a period of up to 15 years.'); return; }
    const ledger = projectedKind === 'savings' && ledgerRate && covered ? accrued : null;
    if (ledger && from !== evidence.data?.fromOn) { setError('Use the ledger start date or enter an opening balance.'); return; }
    const openingMinor = ledger ? ledger.openingMinor : parseRupees(formText(fields, 'principal'));
    const employerEpfMinor = projectedKind === 'epf' ? parseRupees(formText(fields, 'employer')) : null;
    if (openingMinor == null || openingMinor < 0 || (projectedKind === 'epf' && (employerEpfMinor == null || employerEpfMinor < 0))) { setError('Enter non-negative balances from your account evidence.'); return; }
    if (projectedKind !== 'fd' && !ledger && !formText(fields, 'constant')) { setError('Confirm the balance assumption for the projection.'); return; }
    const posted = accrued?.posted ?? entries.map(entry => ({ on: entry.valueOn, amountMinor: entry.amountMinor, source: entry.grade === 'confirmed' ? 'Confirmed ledger entry' : 'Ledger entry you recorded' }));
    const common = { from, through, asOf, posted };
    const rates = [{ from, until: through, annualRate: rate / 100, source }];
    try {
      const frequency = formText(fields, 'frequency') as keyof typeof compounding;
      const dayCount = formText(fields, 'dayCount') as NonNullable<MoneyAccrualAccount['terms']>['dayCount'];
      const value = projectedKind === 'fd' ? projectInterestAccount({ kind: 'fd', ...common, principalMinor: openingMinor,
        annualRate: rate / 100, compoundsPerYear: compounding[frequency], dayCount, termsSource: source })
        : projectedKind === 'savings' ? projectInterestAccount({ kind: 'savings', ...common, openingMinor,
          movements: ledger?.movements ?? [], movementsComplete: true,
          terms: [{ from, until: through, source, slabs: [{ lowerMinor: 0, annualRate: rate / 100 }] }] })
        : projectedKind === 'ppf' ? projectInterestAccount({ kind: 'ppf', ...common, openingMinor, movements: [], rates })
        : projectInterestAccount({ kind: 'epf', ...common, rates,
          balances: monthsIn(from, through).map(month => ({ month, employeeMinor: openingMinor, employerEpfMinor: employerEpfMinor! })) });
      if (projectedKind === 'fd' && fields.get('saveTerms') === 'on') {
        if (!['simple', 'annual', 'quarterly', 'monthly'].includes(frequency) || !['actual_365', 'actual_366', 'actual_actual'].includes(dayCount) ||
          through <= from || openingMinor <= 0) { setError('Enter dated deposit terms and a positive principal.'); return; }
        const terms = accrued?.terms;
        const receipt = await action.doCommand(makeMoneyCommand('money_interest_rules', terms ? 'update' : 'create',
          { accountId: account.id, annualRate: String(rate / 100), compounding: frequency, dayCount, startedOn: from, maturityOn: through, principalMinor: openingMinor },
          terms?.id, terms?.version), { label: 'Deposit terms saved' });
        if (!receipt) return;
      }
      setResult(value); setError(''); setOpen(false);
    } catch { setError('The interest calculation needs a valid source for this period.'); }
  }
  return <MoneySection title="Interest">
    <div className="v7-card money-list">
      {accrued?.posted.length ? accrued.posted.slice(-10).map((row, index) => <MoneyRow key={index} leading={<CircleDollarSign/>}
        title="Credited interest" meta={`${moneyDate(row.on)} · ${row.source === 'confirmed' ? 'Confirmed' : row.source === 'alert' ? 'Bank alert' : 'Recorded'}`}
        trailing={<Amount minor={row.amountMinor} detail/>}/>) : entries.slice(0, 10).map(entry => <MoneyRow key={entry.id} leading={<CircleDollarSign/>}
          title="Interest in ledger" meta={`${moneyDate(entry.valueOn)} · ${entry.grade === 'confirmed' ? 'Confirmed' : 'Recorded'}`}
          trailing={<Amount minor={entry.amountMinor} detail/>} to={`/money/spend/e/${entry.id}`}/>)}
      {!accrued?.posted.length && !entries.length && <MoneyRow title="No interest credits recorded"/>}
      {displayed ? <><MoneyRow title={result ? 'What-if accrued estimate' : 'Accrued estimate'} trailing={<><Amount minor={displayed.accruedMinor}/><Grade grade={displayed.accruedMinor == null ? 'missing' : 'estimated'}/></>}/>
        <MoneyRow title="Projected interest" meta={`Through ${moneyDate(displayed.through)}`} trailing={<><Amount minor={displayed.projectedMinor}/><Grade grade={displayed.projectedMinor == null ? 'missing' : 'estimated'}/></>}/></>
        : projectedKind && <MoneyRow title="Accrued estimate" meta="Dated rates and reconciled balances are needed." trailing={<Grade grade="missing"/>}/>}
    </div>
    {displayed && <div className="v7-card money-stack">
      {displayed.sources.map(source => <p key={source} className="money-meta">{!result && source.startsWith('https://')
        ? <a href={source} target="_blank" rel="noreferrer">Official rate · {new URL(source).hostname}</a> : <PrivateText>{source}</PrivateText>}</p>)}
      {displayed.assumptions.map(assumption => <p className="money-meta" key={assumption}>{assumption}</p>)}{hidden && <ShowAmounts/>}</div>}
    {projectedKind && <Button onClick={() => { action.setError(null); setError(''); setLedgerRate(false); setOpen(true); }}>Project interest</Button>}
    {open && projectedKind && <Sheet open title="Project interest" onClose={() => setOpen(false)} className="money-sheet">
      <form className="money-form" onSubmit={calculate}>
        {covered && <label className="money-check"><input type="checkbox" checked={ledgerRate} onChange={event => setLedgerRate(event.target.checked)}/> Use complete daily ledger balances</label>}
        <div className="money-form-columns"><MoneyDateChoices today={today} key={String(ledgerRate)} name="from" label="Rate and balance start" defaultValue={ledgerRate ? evidence.data?.fromOn : `${today.slice(0, 7)}-01`} readOnly={ledgerRate} required/>
          <MoneyDateChoices today={today} name="through" label={projectedKind === 'fd' ? 'Maturity date' : 'End of projection'} defaultValue={projectedKind === 'fd' ? nextYear(today) : `${today.slice(0, 4)}-12-31`} required/></div>
        <div className="money-form-columns">{!ledgerRate && <Field name="principal" label={projectedKind === 'epf' ? 'Employee EPF balance (₹)' : projectedKind === 'fd' ? 'Deposit principal (₹)' : 'Opening balance (₹)'} inputMode="decimal" required/>}
          {projectedKind === 'epf' && <Field name="employer" label="Employer EPF balance (₹)" inputMode="decimal" required/>}
          <Field name="rate" label="Annual interest rate (%)" type="number" min={0} max={50} step="0.01" required/></div>
        <Field name="source" label="Statement, deposit terms or rate notice" placeholder="e.g. Passbook dated 31 March" maxLength={120} required/>
        {projectedKind === 'fd' ? <><div className="money-form-columns"><SelectField label="Compounding" name="frequency" defaultValue="quarterly"><option value="simple">Simple interest</option><option value="annual">Yearly</option>
          <option value="quarterly">Quarterly</option><option value="monthly">Monthly</option></SelectField><SelectField label="Day count" name="dayCount" defaultValue="actual_365">
          <option value="actual_365">Actual / 365</option><option value="actual_366">Actual / 366</option><option value="actual_actual">Actual / actual</option></SelectField></div>
          <label className="money-check"><input name="saveTerms" type="checkbox"/> Save these deposit terms</label></>
          : !ledgerRate && <label className="money-check"><input name="constant" type="checkbox" value="yes" required/> Assume the entered balances and rate stay the same</label>}
        {(error || action.error) && <MoneyError>{error || action.error}</MoneyError>}<Button type="submit" variant="primary" loading={action.busy}>Calculate projection</Button>
      </form>
    </Sheet>}
  </MoneySection>;
}
