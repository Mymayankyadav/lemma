import { CalendarDays, ChevronRight, Eye, EyeOff, Hourglass, Landmark, Package, ReceiptText } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import type { MoneySnapshot } from '../../data/money/contract';
import { ListRow } from '../../ui/v8';
import { Amount, MoneyError, MoneyLoading, PrivateText, useMoneyPrivacy } from './components';
import { useBillCommitments } from './billCommitments';
import { usePendingBill } from './BillsOverview';
import { Forecast } from './Forecast';
import { chartFromSnapshot, currentForecast } from './forecastPresentation';
import { ForecastCeiling } from './ForecastCeiling';
import { v12On } from '../../ui/v12/flag';
import { moneyDate } from './format';
import { moneyOverviewFigures, moneyOverviewNeeds } from './overviewPresentation';
import { MoneyAreaRows } from './MoneyAreas';
import './v8-overview.css';

export function AnswerOverview({ snapshot, invest, supplies, proposals, reviewCount = 0 }: {
  snapshot: MoneySnapshot; invest: boolean; supplies: boolean; proposals: boolean; reviewCount?: number;
}) {
  const navigate = useNavigate();
  const { hidden, reveal, conceal } = useMoneyPrivacy();
  const redesigned = v12On();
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
      {reviewCount > 0 && <ListRow title={redesigned ? 'To check' : 'To review'} subtitle={`${reviewCount} ${reviewCount === 1 ? 'item' : 'items'}`}
        leading={<ReceiptText/>} onOpen={() => void navigate('/money/to-review')}/>}
      {notices.slice(0, 3).map(notice => <ListRow key={notice.id} title={<PrivateText>{notice.label}</PrivateText>}
        subtitle={<PrivateText>{notice.detail}</PrivateText>} onOpen={() => void navigate(notice.href)}/>)}
    </div> : !bills.incomplete && <p className="money-meta">No bills or decisions need your attention.</p>}
  </section>;
  const balances = <>
    <dl className="money-answer-strip" data-has-allowance={allowanceMinor !== undefined || undefined} aria-label="Cash overview">
      <div><dt>Balance</dt><dd><Amount minor={balanceMinor}/></dd></div>
      <div><dt>Reserve</dt><dd><Amount minor={reserveMinor}/></dd></div>
      <div className="money-answer-ceiling"><dt>Safe to spend</dt>{v12On() && snapshot.settings.reserveMinor === 0 && safeToSpendMinor == null ? <dd className="money-answer-context"><Link to="/money/settings">Set a reserve to see this</Link></dd> : <dd><ForecastCeiling minor={safeToSpendMinor}/></dd>}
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
  </>;
  return <div className="money-answer-overview">
    {redesigned ? <div className="v12-card money-home-balances">
      <div className="v12-money-title-row"><h2>Balances</h2><button type="button" className="v12-hide-amounts" aria-pressed={hidden} aria-label={hidden ? "Show amounts" : "Hide amounts"} onClick={hidden ? reveal : conceal}>{hidden ? <Eye size={16}/> : <EyeOff size={16}/>}<span>{hidden ? "Show" : "Hide"}</span></button></div>
      {balances}
    </div> : balances}
    {redesigned ? <>
      <section className="money-answer-chart"><ul className="v12-rows"><li><Link className="v12-row" to="/money/forecast"><span className="v12-row-copy"><span className="v12-row-title">Forecast</span></span><span className="v12-row-end"><ChevronRight aria-hidden="true"/></span></Link></li></ul>
      {(!currentForecast(snapshot) || !chartFromSnapshot(snapshot, snapshot.settings.certainty)) && <p className="money-meta">{snapshot.accounts.some(account => !account.archived) ? <Link to="/money/accounts">Confirm balances to see a forecast</Link> : <Link to="/money/accounts/new">Add an account to see a forecast</Link>}</p>}</section>
      {showNeeds && next}
      {!showNeeds && bills.error && <MoneyError retry={bills.retry}>Could not load current bills.</MoneyError>}
      {!showNeeds && bills.loading && <MoneyLoading/>}
      <MoneyAreaRows invest={invest} supplies={supplies} netWorth={snapshot.netWorth?.grade === "missing" ? undefined : snapshot.netWorth?.value} investmentValue={snapshot.investmentValue.grade === "missing" ? undefined : snapshot.investmentValue.value}/>
    </> : <><Forecast snapshot={snapshot} afterChart={next}/>
    <div className="money-answer-list" aria-label="Money accounts and investments">
      <ListRow title="Accounts" leading={<Landmark/>} value={<Amount minor={snapshot.netWorth?.value}/>}
        subtitle={snapshot.netWorth?.value != null ? 'Net worth' : undefined} onOpen={() => void navigate('/money/accounts')}/>
      {invest && snapshot.investmentValue.grade !== 'missing' && snapshot.holdings.length > 0 &&
        <ListRow title="Investments" value={<Amount minor={snapshot.investmentValue.value}/>} onOpen={() => void navigate('/money/invest')}/>}
      {supplies && needs.supplies.slice(0, 3).map(item =>
        <ListRow key={item.id} title={<PrivateText>{item.label}</PrivateText>} leading={<Package/>}
          subtitle={item.status === 'low' ? 'Running low' : item.status === 'out' ? 'Out of stock' : 'Use soon'}
          onOpen={() => void navigate(`/money/supplies/${item.id}`)}/>)}
    </div></>}
    <Link className="money-action" to="/money/ask">Ask Lemma before you buy</Link>
  </div>;
}
