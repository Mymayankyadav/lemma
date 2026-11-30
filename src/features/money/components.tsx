import { useAnimatedNumber } from '../../ui/v7/useAnimatedNumber';
import { AsOf } from '../../ui/v7/AsOf';
import { Button, Sheet, Skeleton } from '../../ui/v7/components';
import { Check, ChevronRight, CircleHelp, Clock3, Equal, Eye, PencilLine, TriangleAlert, Waves } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import type { EvidenceGrade } from '../../data/money/contract';
import { hiddenAmount, maskMoney, moneyClock, moneyDate, moneyText } from './format';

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
  confirmed: 'Confirmed', derived: 'Derived', alert: 'Bank alert', reported: 'You said',
  estimated: 'Estimated', stale: 'Stale', missing: 'Missing',
};
const gradeIcons = { confirmed: Check, derived: Equal, alert: Waves, reported: PencilLine, stale: Clock3, missing: CircleHelp };

export function Grade({ grade, asOf, learning }: { grade: MoneyGrade; asOf?: string | null; learning?: boolean }) {
  const Icon = grade === 'estimated' ? null : gradeIcons[grade];
  return <span className="money-grade" data-grade={grade}>
    {Icon ? <Icon aria-hidden="true"/> : <span className="money-estimate-glyph" aria-hidden="true">≈</span>}
    <span>{gradeNames[grade]}{grade === 'stale' && asOf ? ` · ${moneyDate(asOf)}` : learning ? ' · learning' : ''}</span>
  </span>;
}

type EvidenceDetail = { label: string; fact: MoneyEvidence; correction?: string };
type Privacy = { hidden: boolean; reveal: () => void; evidence: (value: EvidenceDetail) => void };
const MoneyPrivacy = createContext<Privacy>({ hidden: true, reveal: () => undefined, evidence: () => undefined });

export function MoneyPrivacyProvider({ blur = true, children }: { blur?: boolean; children: ReactNode }) {
  const { key } = useLocation();
  const [shownOn, setShownOn] = useState<string | null>(null);
  const [active, setActive] = useState<(EvidenceDetail & { key: string }) | null>(null);
  useEffect(() => {
    function conceal() {
      if (document.visibilityState === 'hidden') {
        setShownOn(null);
        setActive(null);
      }
    }
    document.addEventListener('visibilitychange', conceal);
    return () => document.removeEventListener('visibilitychange', conceal);
  }, []);
  const hidden = blur && shownOn !== key;
  const value = { hidden, reveal: () => setShownOn(key), evidence: (detail: EvidenceDetail) => setActive({ ...detail, key }) };
  return <MoneyPrivacy.Provider value={value}>
    {children}
    {active?.key === key && <Sheet open title={active.label} onClose={() => setActive(null)} className="money-sheet">
      <div className="money-stack money-evidence">
        <div className="money-between"><span className="money-figure-value">{factText(active.fact, hidden, true)}</span><Grade grade={active.fact.grade} asOf={active.fact.asOf}/></div>
        {active.fact.asOf && <p className="money-meta">As of {moneyDate(active.fact.asOf)} at {moneyClock(active.fact.asOf)}</p>}
        {active.fact.note && <p>{hidden ? maskMoney(active.fact.note) : active.fact.note}</p>}
        {!!active.fact.basis?.length && <section className="money-stack">
          <h3 className="money-label">Basis</h3>
          <ul className="money-evidence-list">{active.fact.basis.map((item, index) => <li key={index}>{hidden ? maskMoney(item) : item}</li>)}</ul>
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

export function Amount({ minor, compact, detail, signed }: { minor?: number | null; compact?: boolean; detail?: boolean; signed?: boolean }) {
  const { hidden } = useMoneyPrivacy();
  if (minor == null || !Number.isSafeInteger(minor)) return <>—</>;
  return <span className="money-number">{hidden ? hiddenAmount : moneyText(minor, { compact, detail, signed })}</span>;
}

export function PrivateText({ children }: { children?: string | null }) {
  const { hidden } = useMoneyPrivacy();
  return <>{hidden ? maskMoney(children) : children}</>;
}

export function MoneyFigure({ fact, label, detail, hero, compact, subtitle, correction, learning, certainty }: {
  fact: MoneyEvidence; label: string; detail?: boolean; hero?: boolean; compact?: boolean; subtitle?: ReactNode; correction?: string; learning?: boolean; certainty?: number;
}) {
  const { hidden, reveal, evidence } = useMoneyPrivacy();
  const local = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppress = useRef(false);
  const { key } = useLocation();
  const [single, setSingle] = useState<string | null>(null);
  const concealed = hidden && single !== key;
  const value = typeof fact.value === 'number' && fact.grade !== 'missing' ? fact.value : null;
  const monetary = value !== null && (!fact.unit || fact.unit === 'INR_minor');
  const animated = useAnimatedNumber(value ?? 0, Boolean(hero && monetary && !concealed), 260);
  function stop() { if (local.current !== null) clearTimeout(local.current); local.current = null; }
  useEffect(() => {
    function privacyChanged() { if (document.visibilityState === 'hidden') { stop(); setSingle(null); } }
    document.addEventListener('visibilitychange', privacyChanged);
    return () => { stop(); document.removeEventListener('visibilitychange', privacyChanged); };
  }, []);
  function start() {
    stop();
    suppress.current = false;
    if (monetary && concealed) local.current = setTimeout(() => { suppress.current = true; setSingle(key); }, 300);
  }
  const content = monetary ? concealed ? hiddenAmount : moneyText(hero ? animated : value, { detail, compact }) : factText(fact, concealed, detail);
  const displayLabel = concealed ? maskMoney(label) : label;
  const ariaLabel = monetary && concealed ? `${displayLabel}. Amount hidden. Double-tap to show`
    : certainty !== undefined && monetary ? `${label}, ${content}, ${gradeNames[fact.grade]}, ${certainty}% certainty` : undefined;
  return <button type="button" className={`money-figure${hero ? ' money-figure-hero' : ' v7-card'}`} data-v7-state={hero ? 'row' : 'card'}
    aria-label={ariaLabel} aria-haspopup={monetary && concealed ? undefined : 'dialog'}
    onPointerDown={start} onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
    onClick={() => {
      if (suppress.current) { suppress.current = false; return; }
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
  return hidden ? <button type="button" data-v7-state="button" className="money-quiet-action" onClick={reveal}><Eye aria-hidden="true"/>{children}</button> : null;
}

export function MoneyTabs({ label, links, current }: { label: string; links: readonly { to: string; label: string }[]; current: string }) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = root.current, active = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !active) return;
    const { left, right } = box.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.left < left) box.scrollLeft += item.left - left - 4;
    else if (item.right > right) box.scrollLeft += item.right - right + 4;
  }, [current]);
  return <nav aria-label={label} className="money-tabs" ref={root}>
    {links.map(({ to, label: tab }) => <Link key={to} to={to} data-v7-state="tab" aria-current={to === current ? 'page' : undefined}>{tab}</Link>)}
  </nav>;
}

export function MoneyLink({ to, children, primary = false, state }: { to: string; children: ReactNode; primary?: boolean; state?: unknown }) {
  return <Link to={to} state={state} data-v7-state="button" className={`v7-button v7-${primary ? 'primary' : 'secondary'} money-link-button`}>
    <span className="v7-button-label">{children}</span>
  </Link>;
}

export function MoneyRow({ title, meta, trailing, leading, leadingLabel, to, onClick }: {
  title: ReactNode; meta?: ReactNode; trailing?: ReactNode; leading?: ReactNode; leadingLabel?: string; to?: string; onClick?: () => void;
}) {
  const content = <>{leading && <span className="money-row-leading" aria-hidden={leadingLabel ? undefined : 'true'}>{leading}</span>}
    <span className="money-row-copy"><span className="money-row-title">{title}</span>{meta && <span className="money-meta">{meta}</span>}</span>
    {trailing && <span className="money-row-trailing">{trailing}</span>}
    {!trailing && (to || onClick) && <ChevronRight className="money-row-end" aria-hidden="true"/>}</>;
  if (to) return <Link className="money-row money-row-action" data-v7-state="row" to={to}>{content}</Link>;
  if (onClick) return <button className="money-row money-row-action" data-v7-state="row" type="button" onClick={onClick}>{content}</button>;
  return <div className="money-row">{content}</div>;
}

export function MoneySection({ title, children, className = '' }: { title: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`money-section ${className}`}><h2 className="money-section-title">{title}</h2>{children}</section>;
}

export function MoneyLoading() {
  const [show, setShow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setShow(true), 300); return () => clearTimeout(timer); }, []);
  return <div className="money-loading" aria-busy="true">{show && <><Skeleton/><Skeleton/></>}</div>;
}

export function MoneyEmpty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="v7-card v7-empty-state money-empty"><h2 className="v7-card-title">{title}</h2>{children && <p>{children}</p>}{action}</div>;
}

export function MoneyError({ children, retry }: { children: ReactNode; retry?: () => void }) {
  return <div className="money-error" role="alert"><TriangleAlert aria-hidden="true"/><span>{children}</span>{retry && <Button variant="ghost" onClick={retry}>Retry</Button>}</div>;
}

export function MoneyAsOf({ value, saved }: { value?: string | null; saved: boolean }) {
  const timestamp = value ? Date.parse(value) : NaN;
  return saved && Number.isFinite(timestamp) ? <AsOf at={timestamp} zone="Asia/Kolkata"/> : null;
}
