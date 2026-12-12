import { useAnimatedNumber } from '../../ui/v7/useAnimatedNumber';
import { AsOf } from '../../ui/v7/AsOf';
import { Button, Sheet, Skeleton } from '../../ui/v7/components';
import { ChevronRight, Eye, EyeOff, TriangleAlert } from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import type { EvidenceGrade } from '../../data/money/contract';
import { isFlagOn } from '../../flags';
import { ListRow } from '../../ui/v8';
import { hiddenAmount, maskMoney, moneyClock, moneyDate, moneyText } from './format';
import { toast } from '../../ui/Toast';
import { SCENE_FOR, V12Art } from '../../ui/v12/Artwork';
import { v12On } from '../../ui/v12/flag';
import { amountCheckName, amountPasskeyOfferDeclined, amountPasskeySupport, concealAmounts, confirmAmountPasskey, declineAmountPasskeyOffer,
  hasAmountPasskey, probeAmountPasskey, setUpAmountPasskey, useAmountsRevealed } from './amountReveal';

export type MoneyGrade = EvidenceGrade;
export type MoneyEvidence = {
  value: number | string | null;
  unit?: string;
  grade: MoneyGrade;
  asOf?: string | null;
  basis?: readonly string[];
  note?: string | null;
};

const gradeNames: Record<MoneyGrade, string> = {
  confirmed: 'On record', derived: '', alert: 'Bank alert', reported: 'Entered by you',
  estimated: 'Estimate', stale: 'Last updated', missing: 'Unavailable',
};

export function Grade({ grade, asOf }: { grade: MoneyGrade; asOf?: string | null; learning?: boolean }) {
  if (grade === 'derived') return null;
  return <span className="money-grade" data-grade={grade}>
    {grade === 'estimated' ? '≈ ' : ''}{gradeNames[grade]}{(grade === 'stale' || grade === 'confirmed') && asOf ? ` · ${moneyDate(asOf)}` : ''}
  </span>;
}

type EvidenceDetail = { label: string; fact: MoneyEvidence; correction?: string };
type Privacy = { hidden: boolean; conceal: () => void; reveal: () => void; evidence: (value: EvidenceDetail) => void };
const MoneyPrivacy = createContext<Privacy>({ hidden: true, conceal: () => undefined, reveal: () => undefined, evidence: () => undefined });

export function MoneyPrivacyProvider({ blur = true, children }: { blur?: boolean; children: ReactNode }) {
  const { key } = useLocation();
  const [override, setOverride] = useState<{ key: string; hidden: boolean } | null>(null);
  const [active, setActive] = useState<(EvidenceDetail & { key: string }) | null>(null);
  // N302: a passkey-confirmed reveal lasts for the whole visit, across Money views, until the app is left.
  const visit = useAmountsRevealed();
  const [offer, setOffer] = useState(false), [checking, setChecking] = useState(false), [offerError, setOfferError] = useState('');
  useEffect(() => { void probeAmountPasskey(); }, []);
  useEffect(() => {
    function conceal() {
      if (document.visibilityState === 'hidden') {
        setOverride({ key, hidden: true });
        setActive(null);
      }
    }
    document.addEventListener('visibilitychange', conceal);
    return () => document.removeEventListener('visibilitychange', conceal);
  }, [key]);
  const hidden = visit ? false : override?.key === key ? override.hidden : blur;
  const detailText = active?.key === key ? factText(active.fact, hidden, true) : '';
  const name = amountCheckName();
  async function check(run: () => Promise<boolean>) {
    setChecking(true); setOfferError('');
    try {
      if (await run()) { setOffer(false); return; }
      const message = `Amounts stay hidden: the ${name} was not confirmed.`;
      if (offer) setOfferError(message); else toast(message, { tone: 'danger' });
    } catch (failure) {
      const message = failure instanceof DOMException && failure.name === 'NotAllowedError' ? `The ${name} check was cancelled.` : `This device could not use a ${name}.`;
      if (offer) setOfferError(message); else toast(message, { tone: 'danger' });
    } finally { setChecking(false); }
  }
  function reveal() {
    if (checking) return;
    if (hasAmountPasskey()) { void check(confirmAmountPasskey); return; }
    if (amountPasskeySupport() === true && !amountPasskeyOfferDeclined()) { setOfferError(''); setOffer(true); return; }
    setOverride({ key, hidden: false });
  }
  const value = { hidden, reveal, conceal: () => { concealAmounts(); setOverride({ key, hidden: true }); }, evidence: (detail: EvidenceDetail) => setActive({ ...detail, key }) };
  return <MoneyPrivacy.Provider value={value}>
    {children}
    {offer && <Sheet open title={`Use a ${name} to show amounts`} onClose={() => { if (!checking) setOffer(false); }} className="money-sheet">
      <div className="money-stack">
        <p>{name === 'passkey' ? 'Lemma will ask for this device’s passkey (fingerprint, face or screen lock) before it shows amounts.'
          : 'Lemma will ask for your Android screen lock before it shows amounts.'} Once shown, amounts stay visible on every Money screen until you leave the app.</p>
        {offerError && <MoneyError>{offerError}</MoneyError>}
        <Button variant="primary" loading={checking} onClick={() => void check(setUpAmountPasskey)}>{name === 'passkey' ? 'Set up passkey' : 'Use screen lock'}</Button>
        <Button variant="ghost" disabled={checking} onClick={() => { declineAmountPasskeyOffer(); setOffer(false); setOverride({ key, hidden: false }); }}>Show on this screen only</Button>
      </div>
    </Sheet>}
    {active?.key === key && <Sheet open title={active.label} onClose={() => setActive(null)} className="money-sheet">
      <div className="money-stack money-evidence">
        <div className="money-between"><span className="money-figure-value">{detailText === hiddenAmount ? <HiddenMoney/> : detailText.replaceAll(hiddenAmount, 'hidden amount')}</span><Grade grade={active.fact.grade} asOf={active.fact.asOf}/></div>
        {active.fact.asOf && <p className="money-meta">As of {moneyDate(active.fact.asOf)} at {moneyClock(active.fact.asOf)}</p>}
        {active.fact.note && <p><PrivateText>{active.fact.note}</PrivateText></p>}
        {!!active.fact.basis?.length && <section className="money-stack">
          <h3 className="money-label">Basis</h3>
          <ul className="money-evidence-list">{active.fact.basis.map((item, index) => <li key={index}><PrivateText>{item}</PrivateText></li>)}</ul>
        </section>}
        {active.correction && <Link className="money-action" to={active.correction} onClick={() => setActive(null)}>Fix this</Link>}
      </div>
    </Sheet>}
  </MoneyPrivacy.Provider>;
}

export const useMoneyPrivacy = () => useContext(MoneyPrivacy);

export function factText(fact: MoneyEvidence, hidden: boolean, detail = false): string {
  if (fact.value == null || fact.grade === 'missing') return '—';
  if (typeof fact.value === 'string') return hidden ? maskMoney(fact.value) : fact.value;
  if (fact.unit === 'INR_minor' || !fact.unit) return hidden ? hiddenAmount : moneyText(fact.value, { detail });
  return `${fact.value}${fact.unit === '%' ? '%' : ` ${fact.unit}`}`;
}

function HiddenMoney() {
  return <><span className="money-mask" aria-hidden="true">{hiddenAmount}</span><span className="v7-sr-only">Amount hidden</span></>;
}

export function Amount({ minor, compact, detail, signed }: { minor?: number | null; compact?: boolean; detail?: boolean; signed?: boolean }) {
  const { hidden } = useMoneyPrivacy();
  if (minor == null || !Number.isSafeInteger(minor)) return <>—</>;
  return <span className="money-number">{hidden ? <HiddenMoney/> : moneyText(minor, { compact, detail, signed })}</span>;
}

export function PrivateText({ children }: { children?: string | null }) {
  const { hidden } = useMoneyPrivacy();
  return <>{hidden ? maskMoney(children).replaceAll(hiddenAmount, 'hidden amount') : children}</>;
}

export function MoneyFigure({ fact, label, detail, hero, compact, subtitle, correction, learning, certainty }: {
  fact: MoneyEvidence; label: string; detail?: boolean; hero?: boolean; compact?: boolean; subtitle?: ReactNode; correction?: string; learning?: boolean; certainty?: number;
}) {
  const { hidden, reveal, evidence } = useMoneyPrivacy();
  const concealed = hidden;
  const value = typeof fact.value === 'number' && fact.grade !== 'missing' ? fact.value : null;
  const monetary = value !== null && (!fact.unit || fact.unit === 'INR_minor');
  const animated = useAnimatedNumber(value ?? 0, Boolean(hero && monetary && !concealed), 260);
  const content = monetary ? concealed ? hiddenAmount : moneyText(hero ? animated : value, { detail, compact }) : factText(fact, concealed, detail);
  const displayLabel = concealed ? maskMoney(label) : label;
  const ariaLabel = monetary && concealed ? `${displayLabel.replaceAll(hiddenAmount, 'hidden amount')}. Amount hidden. Double-tap to show`
    : certainty !== undefined && monetary ? `${label}, ${content}, ${gradeNames[fact.grade]}, ${certainty}% certainty` : undefined;
  return <button type="button" className={`v7-card money-figure${hero ? ' money-figure-hero' : ''}`} data-v7-state="card"
    aria-label={ariaLabel} aria-haspopup={monetary && concealed ? undefined : 'dialog'}
    onClick={() => {
      if (monetary && concealed) reveal();
      else evidence({ label, fact, correction });
    }}>
    <span className="money-label">{displayLabel}</span>
    <span className="money-figure-line"><span className="money-figure-value money-number">{content}</span><Grade grade={fact.grade} asOf={fact.asOf} learning={learning}/></span>
    {subtitle && <span className="money-meta">{subtitle}</span>}
  </button>;
}

export function ShowAmounts({ children = 'Show amounts' }: { children?: ReactNode }) {
  const { hidden, reveal } = useMoneyPrivacy();
  return hidden ? <button type="button" data-v7-state="button" className="money-quiet-action money-inline-reveal" onClick={reveal}><Eye aria-hidden="true"/>{children}</button> : null;
}

/** Applies to the full view, including evidence and chart data. */
export function MoneyVisibility() {
  const { hidden, reveal, conceal } = useMoneyPrivacy();
  const Icon = hidden ? Eye : EyeOff;
  const label = hidden ? 'Show amounts' : 'Hide amounts';
  return <button type="button" data-money-visibility="" aria-label={label} title={label} onClick={hidden ? reveal : conceal}><Icon aria-hidden="true"/></button>;
}

type MoneyTabProps = { label: string; links: readonly { to: string; label: string }[]; current: string };

export function MoneyTabs(props: MoneyTabProps) {
  return isFlagOn('v8Look') && props.label !== 'Money' ? <MoneySegments {...props}/> : <LegacyMoneyTabs {...props}/>;
}

function MoneySegments({ label, links, current }: MoneyTabProps) {
  const [collapsed, setCollapsed] = useState(false);
  const previous = useRef(0);
  useEffect(() => {
    function scroll() {
      const next = Math.max(0, window.scrollY);
      if (next < 48 || next < previous.current - 12) setCollapsed(false);
      else if (next > 96 && next > previous.current) setCollapsed(true);
      previous.current = next;
    }
    window.addEventListener('scroll', scroll, { passive: true });
    return () => window.removeEventListener('scroll', scroll);
  }, []);
  return <nav className="money-tabs v8-segmented v8-money-segments" aria-label={label} data-collapsed={collapsed || undefined}
    onFocusCapture={() => setCollapsed(false)}>
    {links.map(({ to, label: tab }) => <Link key={to} to={to} className="v8-control v8-segment"
      aria-current={to === current ? 'page' : undefined} onClick={() => setCollapsed(false)}><span>{tab}</span></Link>)}
  </nav>;
}

function LegacyMoneyTabs({ label, links, current }: MoneyTabProps) {
  const nav = useRef<HTMLElement>(null);
  const secondary = label !== 'Money';
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const row = nav.current;
    if (!secondary || !row) return;
    const active = row.querySelector<HTMLElement>('[aria-current="page"]');
    const last = row.lastElementChild;
    const measure = () => setMore(Boolean(last && last.getBoundingClientRect().right > row.getBoundingClientRect().right));
    const revealActive = () => {
      if (active) {
        const bounds = row.getBoundingClientRect(), tab = active.getBoundingClientRect();
        if (tab.right > bounds.right) row.scrollLeft += Math.ceil(tab.right - bounds.right) + 1;
        else if (tab.left < bounds.left) row.scrollLeft -= Math.ceil(bounds.left - tab.left) + 1;
      }
      measure();
    };
    revealActive();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(revealActive);
    observer?.observe(row);
    for (const link of row.children) observer?.observe(link);
    row.addEventListener('scroll', measure, { passive: true });
    return () => { observer?.disconnect(); row.removeEventListener('scroll', measure); };
  }, [secondary, current]);
  return <nav ref={nav} aria-label={label} data-more-tabs={secondary && more || undefined}
    className={secondary ? 'money-tabs money-tabs-secondary' : 'money-tabs money-tabs-primary'}>
    {links.map(({ to, label: tab }) => <Link key={to} to={to} data-v7-state="tab" aria-current={to === current ? 'page' : undefined}>{tab}</Link>)}
  </nav>;
}

export function MoneyLink({ to, children, primary = false, state }: { to: string; children: ReactNode; primary?: boolean; state?: unknown }) {
  const { pathname } = useLocation();
  const nextState = isFlagOn('v8Look') && to === '/money/log'
    ? { ...(state && typeof state === 'object' ? state : {}), moneyBackground: pathname, moneyReturnTo: pathname } : state;
  return <Link to={to} state={nextState} data-v7-state="button" className={`v7-button v7-${primary ? 'primary' : 'secondary'} money-link-button`}>
    <span className="v7-button-label">{children}</span>
  </Link>;
}

type MoneyRowProps = {
  title: ReactNode; meta?: ReactNode; trailing?: ReactNode; leading?: ReactNode; leadingLabel?: string; to?: string; onClick?: () => void;
};

export function MoneyRow(props: MoneyRowProps) {
  return isFlagOn('v8Look') ? <V8MoneyRow {...props}/> : <LegacyMoneyRow {...props}/>;
}

function V8MoneyRow({ title, meta, trailing, leading, leadingLabel, to, onClick }: MoneyRowProps) {
  const navigate = useNavigate();
  return <ListRow title={title} subtitle={meta} value={trailing}
    leading={leadingLabel ? <span aria-label={leadingLabel}>{leading}</span> : leading}
    onOpen={to ? () => { void navigate(to); } : onClick}/>;
}

function LegacyMoneyRow({ title, meta, trailing, leading, leadingLabel, to, onClick }: MoneyRowProps) {
  const content = <>{leading && <span className="money-row-leading" aria-hidden={leadingLabel ? undefined : 'true'}>{leading}</span>}
    <span className="money-row-copy"><span className="money-row-title">{title}</span>{meta && <span className="money-meta">{meta}</span>}</span>
    {trailing && <span className="money-row-trailing">{trailing}</span>}
    {!trailing && (to || onClick) && <ChevronRight className="money-row-end" aria-hidden="true"/>}</>;
  if (to) return <Link className="money-row money-row-action" data-v7-state="row" to={to}>{content}</Link>;
  if (onClick) return <button className="money-row money-row-action" data-v7-state="row" type="button" onClick={onClick}>{content}</button>;
  return <div className="money-row">{content}</div>;
}

export function MoneySection({ title, children, className = '' }: { title: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`money-section ${className}`}><h2 className="v7-subhead v7-editorial-subhead money-section-title">{title}</h2>{children}</section>;
}

export function MoneyLoading() {
  const [show, setShow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setShow(true), 300); return () => clearTimeout(timer); }, []);
  return <div className="money-loading" aria-busy="true">{show && <><Skeleton/><Skeleton/></>}</div>;
}

export function MoneyEmpty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="v7-card v7-empty-state money-empty">{v12On() && <V12Art scene={SCENE_FOR.money} size="empty"/>}<h2 className="v7-card-title">{title}</h2>{children && <p>{children}</p>}{action}</div>;
}

export function MoneyError({ children, retry }: { children: ReactNode; retry?: () => void }) {
  return <div className="money-error" role="alert"><TriangleAlert aria-hidden="true"/><span>{children}</span>{retry && <Button variant="ghost" onClick={retry}>Retry</Button>}</div>;
}

export function MoneyAsOf({ value, saved }: { value?: string | null; saved: boolean }) {
  const timestamp = value ? Date.parse(value) : NaN;
  return saved && Number.isFinite(timestamp) ? <AsOf at={timestamp} zone="Asia/Kolkata"/> : null;
}
