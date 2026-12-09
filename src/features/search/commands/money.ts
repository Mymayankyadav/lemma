import { parseMoneyCapture } from '../../../data/money/capture';
import { makeMoneyCommand } from '../../../data/money/value';
import { hiddenAmount, maskMoney, moneyText, moneyViewDate } from '../../money/format';
import type { SearchCommand } from './types';

export const logCommand: SearchCommand = {
  name: 'log', usage: '/log ₹250 lunch',
  preview(args, { money }) {
    if (!money?.enabled || money.locked) return { title: 'Log money', detail: 'Open and unlock Money to log an entry.' };
    if (!money.snapshot) return { title: 'Log money', detail: 'Waiting for your Money accounts.' };
    const snapshot = money.snapshot;
    const hidden = money.hidden ?? snapshot.settings.blurAmounts;
    const today = moneyViewDate(snapshot);
    const draft = parseMoneyCapture(args, snapshot.accounts, snapshot.categories, today);
    if (!args || !draft.amountMinor || draft.warnings.some(warning => warning !== 'Choose the account.')) return null;
    const accounts = snapshot.accounts.filter(account => !account.archived);
    const category = snapshot.categories.find(row => row.id === draft.categoryId);
    const recent = snapshot.entries.find(entry => entry.status === 'posted' && entry.categoryId === category?.id);
    const account = accounts.find(row => row.id === draft.accountId) ?? accounts.find(row => row.id === recent?.accountId) ?? accounts[0];
    if (!account) return { title: 'Log money', detail: 'Add an account in Money to keep a ledger.' };
    const merchantText = draft.noteText.replace(/\b(?:today|yesterday|\d{4}-\d{2}-\d{2})\b/gi, '').trim();
    const amountMinor = draft.amountMinor;
    const amount = hidden ? hiddenAmount : moneyText(Math.abs(amountMinor), { detail: amountMinor % 100 !== 0 });
    const label = (text: string) => hidden ? maskMoney(text) : text;
    const title = `${draft.income ? 'Log income' : 'Log a spend'} · ${amount}`;
    let command: ReturnType<typeof makeMoneyCommand> | undefined;
    return {
      title, detail: [label(merchantText), label(account.label), draft.valueOn].filter(Boolean).join(' · '),
      async execute(context) {
        const [{ getMoneyApi }, { commandApplied }] = await Promise.all([import('../../../data/money/api'), import('../../money/actions')]);
        context.assertCurrent();
        const api = getMoneyApi();
        command ??= makeMoneyCommand('money_entries', 'create_manual', { amountMinor, accountId: account.id, valueOn: draft.valueOn,
          currency: 'INR', merchantText, noteText: '', categoryId: draft.categoryId });
        const receipt = await api.command(command);
        context.assertCurrent();
        if (!commandApplied(receipt)) throw Error('Could not log this entry. Check the details in Money.');
        const id = command.target.id;
        const version = receipt.changed.find(row => row.id === id && row.resource === 'money_entries')?.version ?? 1;
        const reverse = makeMoneyCommand('money_entries', 'reverse', { reasonText: 'Undo entry' }, id, version);
        const refresh = () => {
          window.dispatchEvent(new Event('lemma:money-changed'));
          context.invalidate?.(['money', 'home', 'calendar']);
        };
        refresh();
        return { message: draft.income ? 'Income logged' : 'Spend logged', async undo() {
          if (!commandApplied(await api.command(reverse))) throw Error('This entry has changed. Open Money to review it.');
          refresh();
        } };
      },
    };
  },
};
