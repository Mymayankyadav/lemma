import {motionTable} from './motionTable';

type Row = (typeof motionTable)[keyof typeof motionTable];
type Move = {from: number; to: number; at: number; row: Row; draw: (x: number) => void; finish: () => void};
const moves = new Map<Element, Move>();
let frame = 0;

function value(move: Move, now: number) {
  const {from, to, at, row: {start, ms, points: [x1,y1,x2,y2]}} = move;
  const x = Math.max(0, (now - at - start) / ms);
  if (x >= 1) return to;
  if (!x) return from;
  const cubic = (t: number, a: number, b: number) => t * (3*(1-t)*((1-t)*a+t*b) + t*t);
  let lo = 0, hi = 1;
  for (let i=0; i<16; i++) {
    const mid = (lo+hi)/2;
    if (cubic(mid,x1,x2) < x) lo = mid;
    else hi = mid;
  }
  return from + (to-from)*cubic((lo+hi)/2,y1,y2);
}

function tick(now: number) {
  frame = 0;
  for (const [element, move] of moves) {
    const next = value(move,now);
    move.draw(next);
    if (next === move.to || !element.isConnected) {
      moves.delete(element);
      move.finish();
    }
  }
  if (moves.size) frame = requestAnimationFrame(tick);
}

/** A reversed motion starts at the currently visible edge. The layout
 * already has its final width, so the clock only writes transforms. */
export function moveBar(bar: HTMLElement, side: 'left'|'right', width: number) {
  const before = bar.getBoundingClientRect().width;
  moves.delete(bar);
  bar.style.removeProperty('transform');
  bar.style.removeProperty('will-change');
  bar.style.setProperty('--bar-give-right', (side==='right'?width:0)+'px');
  bar.style.setProperty('--bar-give-left', (side==='left'?width:0)+'px');
  const after = bar.getBoundingClientRect().width;
  if (!before || !after || before===after || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  bar.style.transformOrigin = side==='right'?'left':'right';
  bar.style.willChange = 'transform';
  const draw = (x:number) => { bar.style.transform = `scaleX(${x / after})`; };
  draw(before);
  moves.set(bar,{from:before,to:after,at:performance.now(),
    row:motionTable[before>after?'button.back':'button.put'],draw,finish:()=>{
      for (const name of ['transform','transform-origin','will-change']) bar.style.removeProperty(name);
      bar.dispatchEvent(new Event('line:placed',{bubbles:true}));
    }});
  if (!frame) frame=requestAnimationFrame(tick);
}
/** CSS animation shorthand for a named part. The caller supplies the keyframes, never a clock. */
export function partMotion(name: keyof typeof motionTable, keyframes: string) {
  const {start, ms, points} = motionTable[name];
  return keyframes + ' ' + ms + 'ms cubic-bezier(' + points.join(',') + ') ' + start + 'ms both';
}
