import { CalendarDays, ChevronRight, Hourglass, Landmark, Package, Plus, ReceiptText } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import type { MoneySnapshot } from '../../data/money/contract';
import { ListRow } from '../../ui/v8';
import { Amount, MoneyError, MoneyLoading, PrivateText } from './components';
import { useBillCommitments } from './billCommitments';
import { usePendingBill } from './BillsOverview';
import { Forecast } from './Forecast';
import { ForecastCeiling } from './ForecastCeiling';
import { moneyDate } from './format';
import { moneyOverviewFigures, moneyOverviewNeeds } from './overviewPresentation';
import './v8-overview.css';

export function AnswerOverview({ snapshot, invest, supplies, proposals, reviewCount = 0 }: {
  snapshot: MoneySnapshot; invest: boolean; supplies: boolean; proposals: boolean; reviewCount?: number;
}) {
  const navigate = useNavigate();
  const { balanceMinor, reserveMinor, safeToSpendMinor, savedCertainty, dailyMinor, allowanceMinor, horizonOn } = moneyOverviewFigures(snapshot);
  const needs = moneyOverviewNeeds(snapshot);
  const pendingBill = usePendingBill(snapshot.mode);
  const bills = useBillCommitments(snapshot, pendingBill);
  const notices = snapshot.notices.filter(notice => /^\/money(?:\/|$)/.test(notice.href) &&
    (proposals || !notice.href.includes('inbox')) &&
    (!reviewCount || !/^\/money\/(?:inbox|proposals|review|to-review)(?:\/|$)/.test(notice.href)));
  const waiting = needs.wishlist[0];
  const showNeeds = Boolean(bills.needs.length || needs.decisions.length || waiting || notices.length || reviewCount);
  const next = <section className="money-answer-needs" aria-label="Needs you">
    <h2>Needs you</h2>
    {bills.loading && <MoneyLoading/>}
    {bills.error && <MoneyError retry={bills.retry}>Could not load current bills.</MoneyError>}
    {showNeeds ? <div className="money-answer-list">
      {bills.needs.slice(0, 3).map(row => <ListRow key={row.id} title={<PrivateText>{row.label}</PrivateText>}
        leading={<CalendarDays/>} subtitle={moneyDate(row.dueOn)} value={<Amount minor={row.amountMinor}/>}
        onOpen={() => void navigate('/money/bills')}/>)}
      {bills.needs.length > 3 && <ListRow title="All bills" value={<ChevronRight size={18} aria-hidden="true"/>}
        onOpen={() => void navigate('/money/bills')}/>}
      {needs.decisions.slice(0, 3).map(row => <ListRow key={row.id} title={<PrivateText>{row.title}</PrivateText>}
        leading={<Hourglass/>} subtitle="Decision waiting" onOpen={() => void navigate(`/money/d/${row.id}`)}/>)}
      {waiting && <ListRow title={<PrivateText>{waiting.title}</PrivateText>} leading={<Hourglass/>}
        subtitle={`Wishlist · ${moneyDate(waiting.checkOn)}`} onOpen={() => void navigate('/money/wishlist')}/>}
      {reviewCount > 0 && <ListRow title="To review" subtitle={`${reviewCount} ${reviewCount === 1 ? 'item' : 'items'}`}
        leading={<ReceiptText/>} onOpen={() => void navigate('/money/to-review')}/>}
      {notices.slice(0, 3).map(notice => <ListRow key={notice.id} title={<PrivateText>{notice.label}</PrivateText>}
        subtitle={<PrivateText>{notice.detail}</PrivateText>} onOpen={() => void navigate(notice.href)}/>)}
    </div> : !bills.incomplete && <p className="money-meta">No bills or decisions need your attention.</p>}
  </section>;
  return <div className="money-answer-overview">
    <dl className="money-answer-strip" data-has-allowance={allowanceMinor !== undefined || undefined} aria-label="Cash overview">
      <div><dt>Balance</dt><dd><Amount minor={balanceMinor}/></dd></div>
      <div><dt>Reserve</dt><dd><Amount minor={reserveMinor}/></dd></div>
      <div className="money-answer-ceiling"><dt>Safe to spend</dt><dd><ForecastCeiling minor={safeToSpendMinor}/></dd>
        {savedCertainty !== undefined && <dd className="money-answer-context">Saved · {savedCertainty}% confidence</dd>}
        {horizonOn && <dd className="money-answer-context">Through {moneyDate(horizonOn)}</dd>}
      </div>
      {allowanceMinor !== undefined && <div><dt>Allowance</dt><dd><Amount minor={allowanceMinor}/></dd>
        {allowanceMinor != null && <dd className="money-answer-context">Budgeted</dd>}
      </div>}
    </dl>
    {dailyMinor !== undefined && allowanceMinor === undefined && <p className="money-answer-daily money-meta">
      About <ForecastCeiling minor={dailyMinor} daily approximate={false}/> a day
    </p>}
    <Forecast snapshot={snapshot} afterChart={next}/>
    <div className="money-answer-list" aria-label="Money accounts and investments">
      <ListRow title="Accounts" leading={<Landmark/>} value={<Amount minor={snapshot.netWorth?.value}/>}
        subtitle={snapshot.netWorth?.value != null ? 'Net worth' : undefined} onOpen={() => void navigate('/money/accounts')}/>
      {invest && snapshot.investmentValue.grade !== 'missing' && snapshot.holdings.length > 0 &&
        <ListRow title="Investments" value={<Amount minor={snapshot.investmentValue.value}/>} onOpen={() => void navigate('/money/invest')}/>}
      {supplies && needs.supplies.slice(0, 3).map(item =>
        <ListRow key={item.id} title={<PrivateText>{item.label}</PrivateText>} leading={<Package/>}
          subtitle={item.status === 'low' ? 'Running low' : item.status === 'out' ? 'Out of stock' : 'Use soon'}
          onOpen={() => void navigate(`/money/supplies/${item.id}`)}/>)}
    </div>
    <div className="money-answer-actions">
      <Link className="v8-control v8-action-button v8-primary" to="/money/log" state={{ moneyBackground: '/money', moneyReturnTo: '/money' }}>
        <Plus size={18} aria-hidden="true"/> Log money
      </Link>
      <Link className="v8-control v8-action-button" to="/money/ask">Ask Lemma</Link>
    </div>
  </div>;
}
