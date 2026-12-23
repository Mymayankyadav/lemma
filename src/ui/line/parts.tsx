import type {ReactElement} from 'react';
import type {SubjectColour} from './subjects';
import type {ButtonHTMLAttributes, ElementType, MouseEvent, ReactNode} from 'react';
import {Link, type LinkProps} from 'react-router';
import {Icon, type LineIconName} from './Icon';

const names = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' ');
const sign = (icon: ReactNode | LineIconName, size: number) => typeof icon === 'string' ? <Icon name={icon as LineIconName} size={size}/> : icon;

type Data = {[key: `data-${string}`]: string | undefined};
type Press = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className'> & Data;
type Go = {to: LinkProps['to']; state?: unknown; replace?: boolean; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void; 'aria-label'?: string} & Data;
/** A control either does something (`onClick`) or goes somewhere (`to`). */
type Control = (Press & {to?: undefined}) | Go;
function Press({className, children, control}: {className: string; children: ReactNode; control: Control}) {
  if (control.to !== undefined) return <Link {...control} className={className}>{children}</Link>;
  const {to: _, ...press} = control;
  return <button {...press} type="button" className={className}>{children}</button>;
}

/** 52 px high (`small`: 48). `primary` is filled, `outline` has an edge, `gold` is the one thing to do on a colour, `quiet` is
 *  a filled one beside a primary. `grow` shares a row with its neighbour. */
export function Button({kind = 'primary', small, grow, icon, children, className, ...control}: Control & {
  kind?: 'primary' | 'outline' | 'gold' | 'quiet'; small?: boolean; grow?: boolean; icon?: ReactNode | LineIconName; children: ReactNode; className?: string}) {
  return <Press className={names('ln-button', `ln-button-${kind}`, small && 'ln-button-small', grow && 'ln-grow', className)} control={control as Control}>
    {sign(icon, small ? 20 : 22)}<span>{children}</span></Press>;
}

/** A 48 px round control with a sign only. */
export function IconButton({icon, label, size = 25, ...control}: Control & {icon: ReactNode | LineIconName; label: string; size?: number}) {
  return <Press className="ln-icon-button" control={{...control, 'aria-label': label} as Control}>{sign(icon, size)}</Press>;
}

/** The page's title with Back before it and up to two controls after it. */
export function PageHead({title, sub, back, onBack, backLabel = 'Back', actions, as: Title = 'h1'}: {
  title: ReactNode; sub?: ReactNode; back?: LinkProps['to']; onBack?: () => void; backLabel?: string; actions?: ReactNode; as?: ElementType}) {
  const lead = back !== undefined || onBack !== undefined;
  return <header data-part="page-head" className="ln-page-head" data-lead={lead || undefined} data-actions={actions ? '' : undefined}>
    {back !== undefined ? <IconButton icon="back" size={26} label={backLabel} to={back}/> : onBack && <IconButton icon="back" size={26} label={backLabel} onClick={onBack}/>}
    <div className="ln-page-head-words"><Title className="ln-title" tabIndex={-1} data-reading-anchor="">{title}</Title>{sub && <div className="ln-sub">{sub}</div>}</div>
    {actions}
  </header>;
}

/** The heading of a part of a page, with an optional quiet end. */
export function SectionHead({children, end}: {children: ReactNode; end?: ReactNode}) {
  return <div className="ln-section-head"><h2>{children}</h2>{end}</div>;
}

export type RowTone = 'tint' | 'marigold' | 'hibiscus' | 'mint' | 'violet' | 'neel' | 'sea' | 'brick';
type RowOwn = {icon?: ReactNode | LineIconName; tone?: RowTone; title: ReactNode; sub?: ReactNode; end?: ReactNode; className?: string};
/** One line of a list: a disc, a title with its quiet line, and a quiet end. Without `to` or `onClick` it is only read, and
 *  `end` can then hold a control. */
export function Row({icon, tone = 'tint', title, sub, end, className, ...control}: (Control | {to?: undefined; onClick?: undefined}) & RowOwn) {
  const body = <>
    {icon && <span className="ln-disc" data-tone={tone} aria-hidden="true">{sign(icon, 23)}</span>}
    <span className="ln-row-words"><span className="ln-row-title">{title}</span>{sub && <span className="ln-sub">{sub}</span>}</span>
    {end && <span className="ln-row-end">{end}</span>}
  </>;
  if (control.to === undefined && !control.onClick) return <div className={names('ln-row', className)}>{body}</div>;
  return <Press className={names('ln-row', className)} control={control as Control}>{body}</Press>;
}
/** Rows with a thin line between them. */
export function Rows({children, label, className}: {children: ReactNode; label?: string; className?: string}) {
  return <div className={names('ln-rows', className)} role={label ? 'group' : undefined} aria-label={label}>{children}</div>;
}

/** A 30 px box in a 48 px touch area. `round` draws the dot of a day's list: a dashed ring, `half` for the one that is now,
 *  a green check when it is done; `colour` is its subject. */
export function Check<C extends SubjectColour | 'quiet'>(props: {checked: boolean; label: string; onChange: (next: boolean) => void;
  disabled?: boolean; round?: boolean; half?: boolean; colour?: C}): ReactElement;
export function Check({checked, label, onChange, disabled, round, half, colour}: {checked: boolean; label: string; onChange: (next: boolean) => void;
  disabled?: boolean; round?: boolean; half?: boolean; colour?: 'neel' | 'brick' | 'sea' | 'quiet'}) {
  return <button type="button" role="checkbox" className="ln-check" data-colour={colour} aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}>
    {round ? <svg className="ln-check-dot" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      {checked ? <><circle className="ln-check-done" cx="15" cy="15" r="13"/><path className="ln-check-tick" d="m9 15.5 4 4 8-8.5" fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></>
        : half ? <><circle cx="15" cy="15" r="11.5" fill="none" stroke="currentColor" strokeWidth="2.8"/><path d="M15 3.5a11.5 11.5 0 0 0 0 23z" fill="currentColor"/></>
        : <><circle cx="15" cy="15" r="11.5" fill="none" stroke="currentColor" strokeWidth="2.8" strokeDasharray="2 5.2" strokeLinecap="round"/><circle cx="15" cy="15" r="3.5" fill="currentColor"/></>}
    </svg> : <span className="ln-check-box" aria-hidden="true">{checked && <Icon name="check" size={20} stroke={2.6}/>}</span>}
  </button>;
}

/** A choice or a filter. `pressed` makes it a toggle. */
export function Pill({pressed, icon, children, ...control}: Control & {pressed?: boolean; icon?: ReactNode | LineIconName; children: ReactNode}) {
  return <Press className="ln-pill" control={{...control, ...(pressed === undefined ? {} : {'aria-pressed': pressed})} as Control}>{sign(icon, 20)}{children}</Press>;
}

export function Switch({checked, label, onChange, disabled}: {checked: boolean; label: string; onChange: (next: boolean) => void; disabled?: boolean}) {
  return <button type="button" role="switch" className="ln-switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}>
    <span className="ln-switch-track" aria-hidden="true"><span className="ln-switch-knob">{checked ? <Icon name="check" size={17} stroke={2.6}/> : <Icon name="minus" size={15} stroke={2.6}/>}</span></span>
  </button>;
}

export type Colour = 'lotus' | 'marigold' | 'leaf' | 'sea' | 'neel' | 'hibiscus' | 'brick' | 'violet' | 'mint' | 'tint' | 'night';
export type FieldColour = Colour | SubjectColour | 'stone-block' | 'marigold-field';
/** A colour field: it sets the words, the quiet words and the line's colours for everything on it. */
export function Field<C extends FieldColour>(props: {colour: C; as?: ElementType; className?: string; children: ReactNode; label?: string}): ReactElement;
export function Field({colour, as: Tag = 'section', className, children, label}: {colour: Colour; as?: ElementType; className?: string; children: ReactNode; label?: string}) {
  return <Tag className={names('ln-field', className)} data-colour={colour} data-ln-scene={colour === 'night' ? 'night' : undefined} aria-label={label}>{children}</Tag>;
}

/** A coloured tile of a two-column page. */
export function Tile<C extends FieldColour>(props: Control & {colour?: C; title: ReactNode; sub?: ReactNode; children?: ReactNode; small?: boolean}): ReactElement;
export function Tile({colour = 'tint', title, sub, children, small, ...control}: Control & {colour?: Colour; title: ReactNode; sub?: ReactNode; children?: ReactNode; small?: boolean}) {
  return <Press className={names('ln-field', 'ln-tile', small && 'ln-tile-small')} control={{...control, 'data-colour': colour} as Control}>
    <span className="ln-tile-title">{title}</span>{sub && <span className="ln-tile-sub">{sub}</span>}{children}</Press>;
}

export type Step = {title: ReactNode; sub?: ReactNode; state: 'done' | 'now' | 'next'; to?: LinkProps['to']; onClick?: () => void; end?: ReactNode};
const f = (n: number) => +n.toFixed(1);
/** The steps drawn as one line: done ones are woven together, the one that is now has a dashed ring, the rest are bare. */
export function Steps({steps, height = 66, label}: {steps: readonly Step[]; height?: 66 | 68 | 76; label?: string}) {
  const R = 17, x = 26, at = (i: number) => height / 2 + i * height;
  const dy = R * R / (height / 2), dx = Math.sqrt(R * R - dy * dy);
  let woven = '';
  const lone: number[] = [];
  for (let i = 0; i < steps.length;) {
    if (steps[i].state !== 'done') { i++; continue; }
    let end = i;
    while (steps[end + 1]?.state === 'done') end++;
    if (end === i) lone.push(i);
    else {
      for (let j = i; j < end; j++) for (const s of [-1, 1]) {
        const [x1, y1, x2, y2] = [x + s * dx, at(j) + dy, x - s * dx, at(j + 1) - dy];
        woven += `M${f(x1)} ${f(y1)}C${f(x1 + (x2 - x1) * .36)} ${f(y1 + (y2 - y1) * .36)} ${f(x1 + (x2 - x1) * .64)} ${f(y1 + (y2 - y1) * .64)} ${f(x2)} ${f(y2)}`;
      }
      woven += `M${f(x - dx)} ${f(at(i) + dy)}A17 17 0 1 1 ${f(x + dx)} ${f(at(i) + dy)}M${f(x + dx)} ${f(at(end) - dy)}A17 17 0 1 1 ${f(x - dx)} ${f(at(end) - dy)}`;
      // A dot between two others has the line on both sides of it.
      for (let j = i + 1; j < end; j++) woven += `M${f(x - dx)} ${f(at(j) - dy)}A17 17 0 0 0 ${f(x - dx)} ${f(at(j) + dy)}M${f(x + dx)} ${f(at(j) - dy)}A17 17 0 0 1 ${f(x + dx)} ${f(at(j) + dy)}`;
    }
    i = end + 1;
  }
  const edge = (i: number) => steps[i].state === 'next' ? 11 : 21;
  const said = {done: 'Done', now: 'Now', next: 'Not yet'};
  return <div className="ln-steps" data-height={height}>
    <svg className="ln-steps-line" viewBox={`0 0 94 ${height * steps.length}`} aria-hidden="true">
      {woven && <path className="ln-steps-thread" d={woven} fill="none" strokeWidth="3.6" strokeLinecap="round"/>}
      {lone.map(i => <circle key={i} className="ln-steps-thread" cx={x} cy={at(i)} r={R} fill="none" strokeWidth="3.6"/>)}
      {steps.map((step, i) => <g key={i}>
        {i + 1 < steps.length && !(step.state === 'done' && steps[i + 1].state === 'done') &&
          <path className="ln-steps-way" d={`M${x} ${at(i) + edge(i)}V${at(i + 1) - edge(i + 1)}`} strokeWidth="3" strokeDasharray="1 7" strokeLinecap="round"/>}
        {step.state === 'done' ? <circle className="ln-steps-done" cx={x} cy={at(i)} r="4.5" strokeWidth="1.5"/>
          : step.state === 'now' ? <><circle className="ln-steps-thread" cx={x} cy={at(i)} r={R} fill="none" strokeWidth="2.6" strokeDasharray="4 5" strokeLinecap="round"/><circle className="ln-steps-now" cx={x} cy={at(i)} r="9"/></>
          : <circle className="ln-steps-next" cx={x} cy={at(i)} r="6"/>}
      </g>)}
    </svg>
    <ol aria-label={label}>{steps.map((step, i) => {
      const words = <><span className="ln-step-title">{step.title}</span>{step.sub ? <span className="ln-sub">{step.sub}</span> : <span className="ln-sr">{said[step.state]}</span>}</>;
      return <li key={i} aria-current={step.state === 'now' ? 'step' : undefined}>
        {step.to !== undefined ? <Link className="ln-step" to={step.to} onClick={step.onClick}>{words}</Link>
          : step.onClick ? <button type="button" className="ln-step" onClick={step.onClick}>{words}</button> : <span className="ln-step">{words}</span>}
        {step.end}
      </li>;
    })}</ol>
  </div>;
}
