import {partMotion} from './motion';
import {useMemo, useState} from 'react';
import {row, spiral, weave, type Dot} from './engine';

const round = (n: number) => +n.toFixed(2);

export type KolamLineProps = {
  /** How many dots stand on the ground, and how many of them the line goes around. */
  total: number; done: number;
  /** `day` fills from the middle out; `row` runs left to right (steps, cards, wickets). */
  shape?: 'day' | 'row'; rows?: number;
  /** Mark the dot after the last looped one as the one that is now. Default: on while something is left. */
  now?: boolean;
  part?: number;
  ground?: 'closing';
  /** The words a screen reader hears instead of the drawing; `false` when the words beside it already say it. */
  label?: string | false;
  unit?: number; width?: number; height?: number; stroke?: number; dot?: number;
};

/** OS-L109 · the line. Colours come from the ground it stands on (`--ln-thread`, `--ln-dot`, `--ln-rest`, `--ln-here`). The
 *  line is drawn once when `done` changes on the page, and stands finished at once when motion is reduced (line.css). */
export function KolamLine({total, done, shape = 'day', rows = 1, now, label, unit, width, height, stroke, dot}: KolamLineProps) {
  const {part, ground} = arguments[0] as KolamLineProps;
  const progress = Number.isFinite(part) ? Math.min(1, Math.max(0, part!)) : 0;
  const count = Math.max(1, Math.round(total)), looped = Math.max(0, Math.min(count, Math.round(done)));
  const [last, setLast] = useState(looped), [changes, setChanges] = useState(0);
  if (last !== looped) { setLast(looped); setChanges(changes + 1); }
  const drawing = useMemo(() => {
    const all: Dot[] = shape === 'row' ? row(count, rows) : spiral(count);
    const reach = Math.max(1, ...all.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))));
    const w = width ?? (shape === 'row' ? Math.ceil(count / rows) * (unit ?? 16) + 6 : 300);
    const h = height ?? (shape === 'row' ? rows * (unit ?? 16) + 4 : 236);
    // The day keeps its 40 px step until the shape would not fit any more.
    const step = unit ?? (shape === 'row' ? 16 : round(Math.min(40, h / (2 * reach + 1.9), w / (2 * reach + 1.9))));
    const cx = shape === 'row' ? step / 2 + 3 : w / 2, cy = shape === 'row' ? (h - (rows - 1) * step) / 2 : h / 2;
    const paths = looped ? weave(all.slice(0, looped), {unit: step, cx, cy}).paths : [];
    return {all, w, h, step, cx, cy, paths};
  }, [count, looped, shape, rows, unit, width, height]);
  const {all, w, h, step, cx, cy, paths} = drawing;
  const r = dot ?? (shape === 'row' ? 2.1 : 4.2), line = stroke ?? (shape === 'row' ? 2.2 : 4.2);
  const here = (now ?? true) && looped < count ? looped : -1;
  const words = label ?? `${looped} of ${count} done`;
  return <svg className="ln-kolam" data-part="line" width={w} height={h} viewBox={`0 0 ${w} ${h}`}
    data-ground={ground} style={ground === 'closing' ? {animation: partMotion('day.done', 'ln-close-day')} : undefined}
    {...(words === false ? {'aria-hidden': true} : {role: 'img', 'aria-label': words})}>
    {paths.map((d, i) => <path key={changes + ':' + i} className={changes ? 'ln-thread ln-draw' : 'ln-thread'} d={d} pathLength={1}
      fill="none" strokeWidth={line} strokeLinejoin="round" strokeLinecap="round"/>)}
    {all.map(([x, y], i) => {
      const px = round(cx + x * step), py = round(cy + y * step);
      if (i !== here) return <circle key={i} className={i < looped ? 'ln-dot' : 'ln-rest'} cx={px} cy={py} r={r}/>;
      return <g key={i}>
        <circle className="ln-here" cx={px} cy={py} r={round(r * 1.9)}/>
        {shape === 'day' && <circle className="ln-here-ring" cx={px} cy={py} r={round(step * .4)} fill="none" strokeWidth={round(Math.max(1.5, line * .5))}
          strokeDasharray={`${round(step * .07)} ${round(step * .1)}`} strokeLinecap="round"/>}
        {shape === 'day' && progress > 0 && <circle className="ln-here-ring ln-timer-ring" cx={px} cy={py} r={round(step * .4)}
          fill="none" strokeWidth={round(Math.max(1.5, line * .5) * 1.9)} pathLength={1} strokeDasharray={progress + ' 1'}
          strokeLinecap="round" transform={'rotate(-90 ' + px + ' ' + py + ')'}/>}
      </g>;
    })}
  </svg>;
}
