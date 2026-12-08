import { Tag } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneyCategoryRule, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import { Button, Sheet } from '../../ui/v7/components';
import { Skeleton, Switch } from '../../ui/v8';
import { MoneyField as Field } from './MoneyField';
import { useOnline } from '../../ui/v7/savedCopy';
import { MoneyError, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { setMoneyRuleEnabled, useMoneyAction } from './actions';
import { formText, SelectField } from './forms';

const methods: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', neft: 'NEFT', imps: 'IMPS', rtgs: 'RTGS',
  nach: 'NACH', cheque: 'Cheque', other: 'Other', netbanking: 'Net banking', wallet: 'Wallet' };

export function CategoryRules({ snapshot }: { snapshot: MoneySnapshot }) {
  const [editor, setEditor] = useState<MoneyCategoryRule | 'new' | null>(null);
  const rule = editor === 'new' ? null : editor;
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction(), online = useOnline();
  const v8 = isFlagOn('v8Look');
  const query = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'category-rules'],
    queryFn: () => getMoneyApi().categoryRules?.() ?? Promise.resolve(snapshot.categoryRules ?? []),
    enabled: snapshot.mode === 'live' && online, retry: false });
  const rules = query.data ?? snapshot.categoryRules ?? [];
  const categories = snapshot.categories.filter(category => category.kind !== 'income' && !/^uncategorised/i.test(category.label));
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const categoryId = formText(fields, 'categoryId'), merchant = formText(fields, 'merchant') || (hidden ? rule?.merchant : null) || null;
    const method = formText(fields, 'method') || null, priority = Number(formText(fields, 'priority'));
    if (!categories.some(row => row.id === categoryId) || !merchant && !method || method && !Object.hasOwn(methods, method) ||
      !Number.isSafeInteger(priority) || priority < 0 || priority > 100) {
      action.setError('Choose an expense category and add a merchant or payment method. Priority must be between 0 and 100.'); return;
    }
    const result = await action.doCommand(makeMoneyCommand('money_category_rules', rule ? 'update' : 'create',
      { categoryId, merchant, method, priority, ...(!v8 || !rule ? {enabled: fields.get('enabled') === 'on'} : {}) },
      rule?.id, rule?.version), { label: 'Category rule saved' });
    if (result) setEditor(null);
  }
  if (snapshot.mode !== 'live') return null;
  return <MoneySection title="Category rules"><div className="v7-card money-list">
    {rules.map(row => {
      const control = <MoneyRow key={row.id} leading={<Tag/>} title={<PrivateText>{snapshot.categories.find(category => category.id === row.category)?.label ?? 'Expense category'}</PrivateText>}
        meta={<PrivateText>{[row.merchant, row.method ? methods[row.method] : null, v8 ? null : row.enabled ? 'On' : 'Off'].filter(Boolean).join(' · ')}</PrivateText>}
        onClick={online ? () => { action.setError(null); setEditor(row); } : undefined}/>;
      return v8 ? <div className="money-rule-control" key={row.id}>{control}
        <Switch label="Rule active" checked={row.enabled} disabled={!online || action.busy}
          onChange={enabled => {void setMoneyRuleEnabled(action, 'money_category_rules', row, enabled);}}/>
      </div> : control;
    })}
    {query.isError ? <MoneyError retry={() => void query.refetch()}>Category rules could not be loaded.</MoneyError> :
      v8 && online && query.isPending && !rules.length ? <Skeleton label="Loading category rules"/> :
      !rules.length && <p className="money-meta money-card-note">Set a rule to categorise future purchases by exact merchant or payment method.</p>}
    {v8 && action.error && !editor && <MoneyError>{action.error}</MoneyError>}
    <Button disabled={!online || !categories.length || rules.length >= 50} onClick={() => { action.setError(null); setEditor('new'); }}>Add category rule</Button>
  </div>
    {editor && <Sheet open title={rule ? 'Edit category rule' : 'Add category rule'} onClose={() => { if (!action.busy) setEditor(null); }} className="money-sheet">
      <form className="money-form" onSubmit={save}>
        <SelectField name="categoryId" label="Expense category" defaultValue={rule?.category ?? ''} required><option value="">Choose a category</option>
          {categories.map(row => <option key={row.id} value={row.id}><PrivateText>{row.label}</PrivateText></option>)}</SelectField>
        <Field key={String(hidden)} name="merchant" label="Exact merchant" maxLength={120} defaultValue={hidden ? '' : rule?.merchant ?? ''} optional/>
        {hidden && rule?.merchant && <ShowAmounts>Show current merchant</ShowAmounts>}
        <SelectField name="method" label="Payment method" defaultValue={rule?.method ?? ''}><option value="">All methods</option>
          {Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectField>
        <Field name="priority" label="Priority" type="number" min={0} max={100} defaultValue={rule?.priority ?? 0} required/>
        <p className="money-meta">When several rules match, the highest priority applies first.</p>
        {(!v8 || !rule) && <label className="money-check"><input type="checkbox" name="enabled" defaultChecked={rule?.enabled ?? true}/> Rule on</label>}
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <Button type="submit" variant="primary" loading={action.busy} disabled={!online}>Save category rule</Button>
      </form>
    </Sheet>}
  </MoneySection>;
}
