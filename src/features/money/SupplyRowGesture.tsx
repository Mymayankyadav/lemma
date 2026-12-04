import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { fromEdge } from '../../ui/v7/edges';

type Gesture = { pointerId: number; x: number; y: number; timer: number; held: boolean };

export function SupplyRowGesture({ children, onHold, onBought, onFinished }: {
  children: ReactNode; onHold: () => void; onBought: () => void; onFinished: () => void;
}) {
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(0);
  const clear = useCallback(() => {
    if (gesture.current) window.clearTimeout(gesture.current.timer);
    gesture.current = null;
  }, []);
  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState !== 'visible') clear(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', clear);
    return () => {
      clear();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', clear);
    };
  }, [clear]);

  return <div className="money-row-wrap" style={{ touchAction: 'pan-y' }}
    onPointerDown={event => {
      if (!event.isPrimary || event.pointerType === 'mouse' || fromEdge(event.clientX) ||
        event.target instanceof Element && event.target.closest('button')) return;
      clear();
      suppressClick.current = 0;
      const next = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, timer: 0, held: false };
      next.timer = window.setTimeout(() => {
        next.held = true;
        suppressClick.current = Date.now() + 600;
        onHold();
      }, 500);
      gesture.current = next;
    }}
    onPointerMove={event => {
      const active = gesture.current;
      if (active?.pointerId === event.pointerId &&
        Math.hypot(event.clientX - active.x, event.clientY - active.y) > 10) window.clearTimeout(active.timer);
    }}
    onPointerUp={event => {
      const active = gesture.current;
      if (active?.pointerId !== event.pointerId) return;
      clear();
      if (active.held) { suppressClick.current = Date.now() + 600; return; }
      const dx = event.clientX - active.x, dy = event.clientY - active.y;
      if (Math.abs(dx) < 60 || Math.abs(dx) <= 1.5 * Math.abs(dy)) return;
      suppressClick.current = Date.now() + 600;
      if (dx > 0) onBought(); else onFinished();
    }}
    onPointerCancel={clear}
    onContextMenu={event => { if (gesture.current) event.preventDefault(); }}
    onClickCapture={event => {
      if (event.detail && Date.now() <= suppressClick.current) {
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = 0;
      }
    }}>{children}</div>;
}
